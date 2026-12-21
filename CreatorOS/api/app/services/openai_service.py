from __future__ import annotations

import json
import re
import time
from dataclasses import dataclass
from typing import Any, cast
from uuid import uuid4

import httpx
from openai import APIConnectionError, APIStatusError, APITimeoutError, OpenAI, RateLimitError
from pydantic import BaseModel

from app.config import get_settings
from app.db import db
from app.security import decrypt_provider_secret

_openai_client: OpenAI | None = None


class TransientAIError(Exception):
    """Retryable AI provider failure (rate limit, timeout, 5xx, network)."""


class PermanentAIError(Exception):
    """Non-retryable AI configuration, request, or schema failure."""


class JobCancelledError(Exception):
    """Raised when a queued/running job is cancelled before committing."""


@dataclass(frozen=True, slots=True)
class ResolvedProvider:
    config_id: str | None
    provider: str
    display_name: str
    model_name: str
    base_url: str
    api_key: str


def get_openai_client() -> OpenAI:
    global _openai_client
    settings = get_settings()
    if not settings.openai_api_key:
        raise PermanentAIError("OPENAI_API_KEY is not configured")
    if _openai_client is None:
        _openai_client = OpenAI(
            api_key=settings.openai_api_key,
            timeout=settings.openai_timeout_seconds,
            max_retries=2,
        )
    return _openai_client


def reset_openai_client() -> None:
    global _openai_client
    _openai_client = None


def resolve_provider_config(
    conn: Any,
    tenant_id: str,
    provider_config_id: str | None = None,
) -> ResolvedProvider | None:
    if provider_config_id:
        row = conn.execute(
            """
            SELECT * FROM ai_provider_configs
            WHERE id = %s AND tenant_id = %s AND is_active = true
            """,
            (provider_config_id, tenant_id),
        ).fetchone()
        if not row:
            return None
    else:
        row = conn.execute(
            """
            SELECT * FROM ai_provider_configs
            WHERE tenant_id = %s AND is_active = true
            ORDER BY is_default DESC, created_at DESC
            LIMIT 1
            """,
            (tenant_id,),
        ).fetchone()

    if row:
        return ResolvedProvider(
            config_id=str(row["id"]),
            provider=row["provider"],
            display_name=row["display_name"],
            model_name=row["model_name"],
            base_url=row["base_url"] or "",
            api_key=decrypt_provider_secret(row["encrypted_api_key"] or ""),
        )

    settings = get_settings()
    if settings.openai_api_key:
        return ResolvedProvider(
            config_id=None,
            provider="openai",
            display_name="OpenAI (.env default)",
            model_name=settings.openai_model,
            base_url="",
            api_key=settings.openai_api_key,
        )
    return None


def _field(value: Any, name: str, default: Any = None) -> Any:
    if isinstance(value, dict):
        return value.get(name, default)
    return getattr(value, name, default)


def extract_response_citations(response: Any) -> list[dict[str, str]]:
    citations: list[dict[str, str]] = []
    seen_urls: set[str] = set()
    for item in _field(response, "output", []) or []:
        if _field(item, "type") != "message":
            continue
        for content in _field(item, "content", []) or []:
            for annotation in _field(content, "annotations", []) or []:
                if _field(annotation, "type") != "url_citation":
                    continue
                citation = _field(annotation, "url_citation", annotation)
                url = str(_field(citation, "url", "")).strip()
                if not url.startswith(("https://", "http://")) or url in seen_urls:
                    continue
                seen_urls.add(url)
                citations.append(
                    {
                        "title": str(_field(citation, "title", "Source page"))[:300],
                        "url": url[:2000],
                    }
                )
                if len(citations) >= 20:
                    return citations
    return citations


def _extract_usage(response: Any) -> tuple[int | None, int | None, int | None]:
    usage = _field(response, "usage")
    if usage is None:
        return None, None, None
    prompt_tokens = _field(usage, "input_tokens") or _field(usage, "prompt_tokens")
    completion_tokens = _field(usage, "output_tokens") or _field(usage, "completion_tokens")
    total_tokens = _field(usage, "total_tokens")
    return prompt_tokens, completion_tokens, total_tokens


def _strip_json_fences(raw_text: str) -> str:
    cleaned = raw_text.strip()
    match = re.match(r"^```(?:json)?\s*(.*?)\s*```$", cleaned, flags=re.DOTALL | re.IGNORECASE)
    if match:
        return match.group(1).strip()
    return cleaned


def _parse_json_model(raw_text: str, response_model: type[BaseModel]) -> dict[str, Any]:
    cleaned = _strip_json_fences(raw_text)
    try:
        parsed = response_model.model_validate_json(cleaned)
        return parsed.model_dump()
    except Exception:
        start = cleaned.find("{")
        end = cleaned.rfind("}")
        if start != -1 and end > start:
            parsed = response_model.model_validate_json(cleaned[start : end + 1])
            return parsed.model_dump()
        raise


def _schema_instructions(instructions: str, response_model: type[BaseModel]) -> str:
    schema_json = json.dumps(response_model.model_json_schema(), ensure_ascii=False)
    return (
        f"{instructions}\n"
        "Do not invent sources or claim verification.\n"
        "Return ONLY valid JSON matching this JSON Schema (no markdown fences or extra prose):\n"
        f"{schema_json}"
    )


def _raise_for_http_status(resp: httpx.Response, provider_label: str) -> None:
    if resp.status_code < 400:
        return
    snippet = resp.text[:400]
    if resp.status_code in {408, 429} or resp.status_code >= 500:
        raise TransientAIError(f"{provider_label} HTTP {resp.status_code}: {snippet}")
    raise PermanentAIError(f"{provider_label} HTTP {resp.status_code}: {snippet}")


def _call_openai(
    *,
    resolved: ResolvedProvider,
    instructions: str,
    input_text: str,
    response_model: type[BaseModel],
    web_search: bool,
) -> tuple[dict[str, Any], list[dict[str, str]], tuple[int | None, int | None, int | None]]:
    settings = get_settings()
    if resolved.config_id is None and not resolved.base_url:
        client = get_openai_client()
    else:
        kwargs: dict[str, Any] = {
            "api_key": resolved.api_key,
            "timeout": settings.openai_timeout_seconds,
            "max_retries": 2,
        }
        if resolved.base_url:
            kwargs["base_url"] = resolved.base_url
        client = OpenAI(**kwargs)

    request_options: dict[str, Any] = {}
    if web_search:
        request_options["tools"] = [{"type": "web_search"}]

    response = client.responses.parse(
        model=resolved.model_name,
        instructions=instructions + "\nDo not invent sources or claim verification.",
        input=input_text,
        text_format=response_model,
        **request_options,
    )
    parsed = response.output_parsed
    if parsed is None:
        raise PermanentAIError("The model returned no structured result")
    result = (
        parsed.model_dump()
        if isinstance(parsed, response_model)
        else response_model.model_validate(parsed).model_dump()
    )
    citations = extract_response_citations(response) if web_search else []
    return result, citations, _extract_usage(response)


def _call_gemini(
    *,
    resolved: ResolvedProvider,
    instructions: str,
    input_text: str,
    response_model: type[BaseModel],
    web_search: bool,
) -> tuple[dict[str, Any], list[dict[str, str]], tuple[int | None, int | None, int | None]]:
    settings = get_settings()
    base = (resolved.base_url or "https://generativelanguage.googleapis.com/v1beta").rstrip("/")
    url = f"{base}/models/{resolved.model_name}:generateContent"
    headers = {"x-goog-api-key": resolved.api_key, "content-type": "application/json"}

    def _build_body(use_search: bool) -> dict[str, Any]:
        if use_search:
            return {
                "systemInstruction": {
                    "parts": [{"text": _schema_instructions(instructions, response_model)}]
                },
                "contents": [{"role": "user", "parts": [{"text": input_text}]}],
                "tools": [{"google_search": {}}],
            }
        return {
            "systemInstruction": {
                "parts": [{"text": instructions + "\nDo not invent sources or claim verification."}]
            },
            "contents": [{"role": "user", "parts": [{"text": input_text}]}],
            "generationConfig": {
                "responseMimeType": "application/json",
                "responseJsonSchema": response_model.model_json_schema(),
            },
        }

    try:
        with httpx.Client(timeout=settings.openai_timeout_seconds) as http:
            resp = http.post(url, headers=headers, json=_build_body(web_search))
            if web_search and resp.status_code == 400:
                resp = http.post(url, headers=headers, json=_build_body(False))
    except (httpx.TimeoutException, httpx.ConnectError, httpx.NetworkError) as exc:
        raise TransientAIError(f"Gemini network/timeout error: {exc}") from exc

    _raise_for_http_status(resp, "Gemini")
    data = resp.json()
    candidates = data.get("candidates") or []
    if not candidates:
        raise PermanentAIError("Gemini returned no candidates")
    parts = ((candidates[0].get("content") or {}).get("parts")) or []
    text = "".join(p.get("text", "") for p in parts if isinstance(p, dict))
    if not text:
        raise PermanentAIError("Gemini returned empty response text")
    result = _parse_json_model(text, response_model)

    citations: list[dict[str, str]] = []
    seen_urls: set[str] = set()
    grounding = candidates[0].get("groundingMetadata") or {}
    for chunk in grounding.get("groundingChunks") or []:
        web = (chunk or {}).get("web") or {}
        c_url = str(web.get("uri") or "").strip()
        if c_url.startswith(("https://", "http://")) and c_url not in seen_urls:
            seen_urls.add(c_url)
            citations.append(
                {
                    "title": str(web.get("title") or "Source page")[:300],
                    "url": c_url[:2000],
                }
            )
            if len(citations) >= 20:
                break

    usage_meta = data.get("usageMetadata") or {}
    usage = (
        usage_meta.get("promptTokenCount"),
        usage_meta.get("candidatesTokenCount"),
        usage_meta.get("totalTokenCount"),
    )
    return result, citations, usage


def _call_anthropic(
    *,
    resolved: ResolvedProvider,
    instructions: str,
    input_text: str,
    response_model: type[BaseModel],
    web_search: bool,
) -> tuple[dict[str, Any], list[dict[str, str]], tuple[int | None, int | None, int | None]]:
    settings = get_settings()
    base = (resolved.base_url or "https://api.anthropic.com").rstrip("/")
    url = f"{base}/v1/messages"
    headers = {
        "x-api-key": resolved.api_key,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
    }
    emit_tool = {
        "name": "emit_structured_output",
        "description": "Emit the final structured JSON response matching the schema.",
        "input_schema": response_model.model_json_schema(),
    }

    def _build_body(use_search: bool) -> dict[str, Any]:
        tools: list[dict[str, Any]] = [emit_tool]
        tool_choice: dict[str, Any] = {"type": "tool", "name": "emit_structured_output"}
        if use_search:
            tools.append({"type": "web_search_20250305", "name": "web_search", "max_uses": 5})
            tool_choice = {"type": "auto"}
        return {
            "model": resolved.model_name,
            "max_tokens": 8192,
            "system": _schema_instructions(instructions, response_model),
            "messages": [{"role": "user", "content": input_text}],
            "tools": tools,
            "tool_choice": tool_choice,
        }

    try:
        with httpx.Client(timeout=settings.openai_timeout_seconds) as http:
            resp = http.post(url, headers=headers, json=_build_body(web_search))
            if web_search and resp.status_code == 400:
                resp = http.post(url, headers=headers, json=_build_body(False))
    except (httpx.TimeoutException, httpx.ConnectError, httpx.NetworkError) as exc:
        raise TransientAIError(f"Anthropic network/timeout error: {exc}") from exc

    _raise_for_http_status(resp, "Anthropic")
    data = resp.json()
    content_blocks = data.get("content") or []

    parsed_result: dict[str, Any] | None = None
    text_chunks: list[str] = []
    citations: list[dict[str, str]] = []
    seen_urls: set[str] = set()

    for block in content_blocks:
        if not isinstance(block, dict):
            continue
        btype = block.get("type")
        if btype == "tool_use" and block.get("name") == "emit_structured_output":
            parsed_result = response_model.model_validate(block.get("input") or {}).model_dump()
        elif btype == "text":
            text_chunks.append(str(block.get("text") or ""))
            for cite in block.get("citations") or []:
                c_url = str((cite or {}).get("url") or "").strip()
                if c_url.startswith(("https://", "http://")) and c_url not in seen_urls:
                    seen_urls.add(c_url)
                    citations.append(
                        {
                            "title": str((cite or {}).get("title") or "Source page")[:300],
                            "url": c_url[:2000],
                        }
                    )
        elif btype == "web_search_tool_result":
            for item in block.get("content") or []:
                if isinstance(item, dict) and item.get("type") == "web_search_result":
                    c_url = str(item.get("url") or "").strip()
                    if c_url.startswith(("https://", "http://")) and c_url not in seen_urls:
                        seen_urls.add(c_url)
                        citations.append(
                            {
                                "title": str(item.get("title") or "Source page")[:300],
                                "url": c_url[:2000],
                            }
                        )

    if parsed_result is None:
        joined = "\n".join(text_chunks).strip()
        if not joined:
            raise PermanentAIError("Anthropic returned no structured output")
        parsed_result = _parse_json_model(joined, response_model)

    usage_raw = data.get("usage") or {}
    in_tok = usage_raw.get("input_tokens")
    out_tok = usage_raw.get("output_tokens")
    total_tok = (in_tok or 0) + (out_tok or 0) if (in_tok is not None or out_tok is not None) else None
    return parsed_result, citations[:20], (in_tok, out_tok, total_tok)


def _call_ollama(
    *,
    resolved: ResolvedProvider,
    instructions: str,
    input_text: str,
    response_model: type[BaseModel],
) -> tuple[dict[str, Any], list[dict[str, str]], tuple[int | None, int | None, int | None]]:
    settings = get_settings()
    base = (resolved.base_url or "http://host.docker.internal:11434").rstrip("/")
    url = f"{base}/api/chat"
    headers = {"content-type": "application/json"}
    if resolved.api_key:
        headers["authorization"] = f"Bearer {resolved.api_key}"

    sys_prompt = _schema_instructions(instructions, response_model)

    def _build_body(fmt: Any) -> dict[str, Any]:
        return {
            "model": resolved.model_name,
            "stream": False,
            "format": fmt,
            "messages": [
                {"role": "system", "content": sys_prompt},
                {"role": "user", "content": input_text},
            ],
        }

    try:
        with httpx.Client(timeout=settings.openai_timeout_seconds) as http:
            resp = http.post(url, headers=headers, json=_build_body(response_model.model_json_schema()))
            if resp.status_code == 400:
                resp = http.post(url, headers=headers, json=_build_body("json"))
    except (httpx.TimeoutException, httpx.ConnectError, httpx.NetworkError) as exc:
        raise TransientAIError(f"Ollama network/timeout error: {exc}") from exc

    _raise_for_http_status(resp, "Ollama")
    data = resp.json()
    content = str(((data.get("message") or {}).get("content")) or "")
    if not content:
        raise PermanentAIError("Ollama returned empty message content")
    result = _parse_json_model(content, response_model)

    in_tok = data.get("prompt_eval_count")
    out_tok = data.get("eval_count")
    total_tok = (in_tok or 0) + (out_tok or 0) if (in_tok is not None or out_tok is not None) else None
    return result, [], (in_tok, out_tok, total_tok)


def _call_openai_compatible(
    *,
    resolved: ResolvedProvider,
    instructions: str,
    input_text: str,
    response_model: type[BaseModel],
) -> tuple[dict[str, Any], list[dict[str, str]], tuple[int | None, int | None, int | None]]:
    if not resolved.base_url:
        raise PermanentAIError("OpenAI-compatible provider requires a Base URL")
    settings = get_settings()
    client = OpenAI(
        api_key=resolved.api_key or "not-needed",
        base_url=resolved.base_url,
        timeout=settings.openai_timeout_seconds,
        max_retries=2,
    )
    sys_prompt = _schema_instructions(instructions, response_model)
    messages = cast(
        Any,
        [
            {"role": "system", "content": sys_prompt},
            {"role": "user", "content": input_text},
        ],
    )
    try:
        completion = client.chat.completions.create(
            model=resolved.model_name,
            messages=messages,
            response_format=cast(Any, {"type": "json_object"}),
        )
    except APIStatusError as exc:
        if exc.status_code == 400:
            completion = client.chat.completions.create(
                model=resolved.model_name,
                messages=messages,
            )
        else:
            raise
    content = str(completion.choices[0].message.content or "")
    if not content:
        raise PermanentAIError("Provider returned empty completion content")
    result = _parse_json_model(content, response_model)
    return result, [], _extract_usage(completion)


def _dispatch_provider(
    *,
    resolved: ResolvedProvider,
    instructions: str,
    input_text: str,
    response_model: type[BaseModel],
    web_search: bool,
) -> tuple[dict[str, Any], list[dict[str, str]], tuple[int | None, int | None, int | None]]:
    if resolved.provider == "openai":
        return _call_openai(
            resolved=resolved,
            instructions=instructions,
            input_text=input_text,
            response_model=response_model,
            web_search=web_search,
        )
    if resolved.provider == "gemini":
        return _call_gemini(
            resolved=resolved,
            instructions=instructions,
            input_text=input_text,
            response_model=response_model,
            web_search=web_search,
        )
    if resolved.provider == "anthropic":
        return _call_anthropic(
            resolved=resolved,
            instructions=instructions,
            input_text=input_text,
            response_model=response_model,
            web_search=web_search,
        )
    if resolved.provider == "ollama":
        return _call_ollama(
            resolved=resolved,
            instructions=instructions,
            input_text=input_text,
            response_model=response_model,
        )
    if resolved.provider == "openai_compatible":
        return _call_openai_compatible(
            resolved=resolved,
            instructions=instructions,
            input_text=input_text,
            response_model=response_model,
        )
    raise PermanentAIError(f"Unsupported AI provider: {resolved.provider}")


def _is_job_cancel_requested(job_id: str | None, tenant_id: str) -> bool:
    if not job_id:
        return False
    with db() as conn:
        row = conn.execute(
            "SELECT cancel_requested FROM jobs WHERE id = %s AND tenant_id = %s",
            (job_id, tenant_id),
        ).fetchone()
    return bool(row and row["cancel_requested"])


class _PingResult(BaseModel):
    ok: bool


def _dedupe_models(names: list[str], limit: int = 500) -> list[str]:
    seen: set[str] = set()
    ordered: list[str] = []
    for raw in names:
        cleaned = str(raw or "").strip()
        if not cleaned or cleaned in seen:
            continue
        seen.add(cleaned)
        ordered.append(cleaned)
        if len(ordered) >= limit:
            break
    return ordered


def discover_provider_models(
    *,
    provider: str,
    base_url: str,
    api_key: str,
) -> list[str]:
    settings = get_settings()
    timeout = min(float(settings.openai_timeout_seconds), 15.0)
    clean_key = api_key.strip()
    clean_base = base_url.strip().rstrip("/")

    try:
        with httpx.Client(timeout=timeout) as http:
            if provider in {"openai", "openai_compatible"}:
                if provider == "openai_compatible" and not clean_base:
                    raise PermanentAIError("OpenAI-compatible provider requires a Base URL")
                effective_base = clean_base or "https://api.openai.com/v1"
                headers: dict[str, str] = {}
                if clean_key:
                    headers["authorization"] = f"Bearer {clean_key}"
                resp = http.get(f"{effective_base}/models", headers=headers)
                _raise_for_http_status(resp, "Provider")
                data = resp.json()
                items = data.get("data") if isinstance(data, dict) else []
                return _dedupe_models(
                    [str(m.get("id") or "") for m in (items or []) if isinstance(m, dict)]
                )

            if provider == "ollama":
                effective_base = clean_base or "http://host.docker.internal:11434"
                headers = {"authorization": f"Bearer {clean_key}"} if clean_key else {}
                resp = http.get(f"{effective_base}/api/tags", headers=headers)
                if resp.status_code == 404:
                    resp = http.get(f"{effective_base}/v1/models", headers=headers)
                    _raise_for_http_status(resp, "Ollama")
                    data = resp.json()
                    items = data.get("data") if isinstance(data, dict) else []
                    return _dedupe_models(
                        [str(m.get("id") or "") for m in (items or []) if isinstance(m, dict)]
                    )
                _raise_for_http_status(resp, "Ollama")
                data = resp.json()
                items = data.get("models") if isinstance(data, dict) else []
                return _dedupe_models(
                    [str(m.get("name") or "") for m in (items or []) if isinstance(m, dict)]
                )

            if provider == "gemini":
                effective_base = clean_base or "https://generativelanguage.googleapis.com/v1beta"
                resp = http.get(
                    f"{effective_base}/models",
                    headers={"x-goog-api-key": clean_key},
                )
                _raise_for_http_status(resp, "Gemini")
                data = resp.json()
                items = data.get("models") if isinstance(data, dict) else []
                names: list[str] = []
                for item in items or []:
                    if not isinstance(item, dict):
                        continue
                    methods = item.get("supportedGenerationMethods")
                    if isinstance(methods, list) and "generateContent" not in methods:
                        continue
                    name = str(item.get("name") or "").removeprefix("models/")
                    if name:
                        names.append(name)
                return _dedupe_models(names)

            if provider == "anthropic":
                effective_base = clean_base or "https://api.anthropic.com"
                resp = http.get(
                    f"{effective_base}/v1/models",
                    headers={
                        "x-api-key": clean_key,
                        "anthropic-version": "2023-06-01",
                    },
                )
                _raise_for_http_status(resp, "Anthropic")
                data = resp.json()
                items = data.get("data") if isinstance(data, dict) else []
                return _dedupe_models(
                    [str(m.get("id") or "") for m in (items or []) if isinstance(m, dict)]
                )
    except (httpx.TimeoutException, httpx.ConnectError, httpx.NetworkError) as exc:
        raise TransientAIError(f"Could not reach provider to list models: {exc}") from exc

    raise PermanentAIError(f"Unsupported AI provider: {provider}")


def test_provider_connection(resolved: ResolvedProvider) -> dict[str, Any]:
    started = time.perf_counter()
    result, _, usage = _dispatch_provider(
        resolved=resolved,
        instructions="Reply with JSON {\"ok\": true}.",
        input_text="Connectivity check.",
        response_model=_PingResult,
        web_search=False,
    )
    latency_ms = int((time.perf_counter() - started) * 1000)
    return {
        "ok": bool(result.get("ok", True)),
        "provider": resolved.provider,
        "model_name": resolved.model_name,
        "latency_ms": latency_ms,
        "total_tokens": usage[2],
    }


def run_structured_agent(
    *,
    tenant_id: str,
    agent_name: str,
    entity_type: str,
    entity_id: str,
    instructions: str,
    payload: dict[str, Any],
    response_model: type[BaseModel],
    web_search: bool = False,
    job_id: str | None = None,
    provider_config_id: str | None = None,
) -> dict[str, Any]:
    with db() as conn:
        resolved = resolve_provider_config(conn, tenant_id, provider_config_id)
    if not resolved:
        raise PermanentAIError(
            "No AI provider configured. Add an API key or Ollama endpoint in AI Providers."
        )

    run_id = str(uuid4())
    started = time.perf_counter()

    with db() as conn:
        conn.execute(
            """
            INSERT INTO agent_runs (
              id, tenant_id, job_id, provider_config_id, provider_name,
              agent_name, entity_type, entity_id, status, model_name, input_summary
            )
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, 'running', %s, %s)
            """,
            (
                run_id,
                tenant_id,
                job_id,
                resolved.config_id,
                resolved.provider,
                agent_name,
                entity_type,
                entity_id,
                resolved.model_name,
                json.dumps(payload, ensure_ascii=False, default=str)[:4000],
            ),
        )

    try:
        if _is_job_cancel_requested(job_id, tenant_id):
            raise JobCancelledError("Job cancelled before model call")

        input_text = json.dumps(payload, ensure_ascii=False, default=str)
        result, citations, usage = _dispatch_provider(
            resolved=resolved,
            instructions=instructions,
            input_text=input_text,
            response_model=response_model,
            web_search=web_search,
        )

        if _is_job_cancel_requested(job_id, tenant_id):
            raise JobCancelledError("Job cancelled while waiting for model response")

        if web_search:
            result["_citations"] = citations

        prompt_tokens, completion_tokens, total_tokens = usage
        duration_ms = int((time.perf_counter() - started) * 1000)

        with db() as conn:
            conn.execute(
                """
                UPDATE agent_runs
                SET status = 'succeeded',
                    prompt_tokens = %s,
                    completion_tokens = %s,
                    total_tokens = %s,
                    duration_ms = %s,
                    output_summary = %s,
                    finished_at = now()
                WHERE id = %s AND tenant_id = %s
                """,
                (
                    prompt_tokens,
                    completion_tokens,
                    total_tokens,
                    duration_ms,
                    json.dumps(result, ensure_ascii=False, default=str)[:4000],
                    run_id,
                    tenant_id,
                ),
            )
        return result

    except JobCancelledError as exc:
        duration_ms = int((time.perf_counter() - started) * 1000)
        with db() as conn:
            conn.execute(
                """
                UPDATE agent_runs
                SET status = 'cancelled', duration_ms = %s, error_message = %s, finished_at = now()
                WHERE id = %s AND tenant_id = %s
                """,
                (duration_ms, str(exc)[:2000], run_id, tenant_id),
            )
        raise

    except (TransientAIError, RateLimitError, APITimeoutError, APIConnectionError) as exc:
        duration_ms = int((time.perf_counter() - started) * 1000)
        with db() as conn:
            conn.execute(
                """
                UPDATE agent_runs
                SET status = 'failed', duration_ms = %s, error_message = %s, finished_at = now()
                WHERE id = %s AND tenant_id = %s
                """,
                (duration_ms, str(exc)[:2000], run_id, tenant_id),
            )
        raise TransientAIError(str(exc)) from exc

    except APIStatusError as exc:
        duration_ms = int((time.perf_counter() - started) * 1000)
        with db() as conn:
            conn.execute(
                """
                UPDATE agent_runs
                SET status = 'failed', duration_ms = %s, error_message = %s, finished_at = now()
                WHERE id = %s AND tenant_id = %s
                """,
                (duration_ms, str(exc)[:2000], run_id, tenant_id),
            )
        if exc.status_code >= 500 or exc.status_code == 429:
            raise TransientAIError(str(exc)) from exc
        raise PermanentAIError(str(exc)) from exc

    except PermanentAIError as exc:
        duration_ms = int((time.perf_counter() - started) * 1000)
        with db() as conn:
            conn.execute(
                """
                UPDATE agent_runs
                SET status = 'failed', duration_ms = %s, error_message = %s, finished_at = now()
                WHERE id = %s AND tenant_id = %s
                """,
                (duration_ms, str(exc)[:2000], run_id, tenant_id),
            )
        raise

    except Exception as exc:
        duration_ms = int((time.perf_counter() - started) * 1000)
        with db() as conn:
            conn.execute(
                """
                UPDATE agent_runs
                SET status = 'failed', duration_ms = %s, error_message = %s, finished_at = now()
                WHERE id = %s AND tenant_id = %s
                """,
                (duration_ms, str(exc)[:2000], run_id, tenant_id),
            )
        raise PermanentAIError(
            f"AI generation failed ({resolved.provider}/{resolved.model_name}): {str(exc)[:300]}"
        ) from exc
