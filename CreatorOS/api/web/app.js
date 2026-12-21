let currentPrincipal = null;
let selectedChannel = "";
let selectedTopic = "";
let currentTopicData = null;
let allTopics = [];
let totalTopics = 0;
let currentOffset = 0;
const PAGE_LIMIT = 50;
let channelsById = new Map();
let aiProviders = [];
let aiProviderCatalog = {};
let selectedProviderId = "";
let envFallbackModel = null;
let dirtyNiche = false;
let dirtyAudience = false;
let batchMode = false;
const selectedBatchIds = new Set();
const assetDrafts = new Map();
const revisionDrafts = new Map();

let toastTimer = null;
let toastActionHandler = null;
let topicFetchController = null;
let activeJobId = null;
let activeJobLabel = "";
let activeJobPollTimer = null;
let aiTimerInterval = null;
let searchDebounceTimer = null;
let arrowNavTimer = null;

const ACTIVE_JOB_STORAGE_KEY = "creatoros_active_job";
const $ = (selector) => document.querySelector(selector);

const connectionState = $("#connectionState");
const disconnectButton = $("#disconnectButton");
const openProvidersButton = $("#openProvidersButton");
const openChannelsButton = $("#openChannelsButton");
const openOpsButton = $("#openOpsButton");
const footerPrincipal = $("#footerPrincipal");

const accessPanel = $("#accessPanel");
const loginForm = $("#loginForm");
const loginEmailInput = $("#loginEmail");
const loginPasswordInput = $("#loginPassword");
const togglePasswordButton = $("#togglePasswordButton");
const connectButton = $("#connectButton");
const connectError = $("#connectError");

const channelSelect = $("#channelSelect");
const channelHint = $("#channelHint");
const aiProviderSelect = $("#aiProviderSelect");
const aiProviderHint = $("#aiProviderHint");
const manageProvidersButton = $("#manageProvidersButton");
const topicForm = $("#topicForm");
const topicFormFields = $("#topicFormFields");
const topicFormError = $("#topicFormError");
const nicheInput = $("#niche");
const audienceInput = $("#audience");
const countSelect = $("#count");
const generateButton = $("#generateButton");

const boardColumn = $("#boardColumn");
const topicView = $("#topicView");
const refreshTopicsButton = $("#refreshTopics");
const topicSearch = $("#topicSearch");
const stageFilter = $("#stageFilter");
const topicSort = $("#topicSort");
const batchModeButton = $("#batchModeButton");
const batchBar = $("#batchBar");
const batchCount = $("#batchCount");
const batchSelectAllButton = $("#batchSelectAllButton");
const batchArchiveButton = $("#batchArchiveButton");
const batchRestoreButton = $("#batchRestoreButton");
const batchCancelButton = $("#batchCancelButton");
const topicList = $("#topicList");
const topicCount = $("#topicCount");
const topicPagination = $("#topicPagination");
const prevPageButton = $("#prevPageButton");
const nextPageButton = $("#nextPageButton");
const paginationInfo = $("#paginationInfo");

const detailPanel = $("#detailPanel");
const detailEmptyState = $("#detailEmptyState");
const detailContent = $("#detailContent");

const aiProgressBanner = $("#aiProgressBanner");
const aiProgressText = $("#aiProgressText");
const aiElapsed = $("#aiElapsed");
const cancelAiButton = $("#cancelAiButton");

const stepTrack = $("#stepTrack");
const mobileStepReadout = $("#mobileStepReadout");
const pipelineSummary = $("#pipelineSummary");

const channelDialog = $("#channelDialog");
const closeChannelDialog = $("#closeChannelDialog");
const channelListContainer = $("#channelListContainer");
const channelForm = $("#channelForm");
const channelFormTitle = $("#channelFormTitle");
const channelEditId = $("#channelEditId");
const channelNameInput = $("#channelNameInput");
const channelLangInput = $("#channelLangInput");
const channelNicheInput = $("#channelNicheInput");
const channelAudienceInput = $("#channelAudienceInput");
const channelStyleInput = $("#channelStyleInput");
const channelFormError = $("#channelFormError");
const resetChannelFormBtn = $("#resetChannelFormBtn");
const saveChannelBtn = $("#saveChannelBtn");

const providersDialog = $("#providersDialog");
const closeProvidersDialog = $("#closeProvidersDialog");
const providersListContainer = $("#providersListContainer");
const providerForm = $("#providerForm");
const providerFormTitle = $("#providerFormTitle");
const providerEditId = $("#providerEditId");
const providerTypeSelect = $("#providerTypeSelect");
const providerDisplayName = $("#providerDisplayName");
const providerModelCombobox = $("#providerModelCombobox");
const providerModelInput = $("#providerModelInput");
const providerModelFetchBtn = $("#providerModelFetchBtn");
const providerModelToggleBtn = $("#providerModelToggleBtn");
const providerModelMenu = $("#providerModelMenu");
const providerBaseUrlWrap = $("#providerBaseUrlWrap");
const providerBaseUrlInput = $("#providerBaseUrlInput");
const providerApiKeyWrap = $("#providerApiKeyWrap");
const providerKeyRequiredMark = $("#providerKeyRequiredMark");
const providerApiKeyInput = $("#providerApiKeyInput");
const toggleProviderKeyBtn = $("#toggleProviderKeyBtn");
const providerKeyHintText = $("#providerKeyHintText");
const providerDefaultCheck = $("#providerDefaultCheck");
const providerFormError = $("#providerFormError");
const resetProviderFormBtn = $("#resetProviderFormBtn");
const saveProviderBtn = $("#saveProviderBtn");

const opsDialog = $("#opsDialog");
const closeOpsDialog = $("#closeOpsDialog");
const opsDialogBody = $("#opsDialogBody");
const adminUsersTabBtn = $("#adminUsersTabBtn");
const adminKeysTabBtn = $("#adminKeysTabBtn");

const toastEl = $("#toast");
const toastMessage = $("#toastMessage");
const toastAction = $("#toastAction");
const toastClose = $("#toastClose");

const STATUS_LABELS = {
  idea: "Idea",
  researching: "Researching",
  researched: "Researched",
  scripted: "Scripted",
  archived: "Archived",
  draft: "Draft",
  pending_review: "Pending review",
  changes_requested: "Changes requested",
  approved: "Approved",
  rejected: "Rejected",
  planning: "Planning",
  assets_pending: "Assets pending",
  ready_to_render: "Ready to render",
  needs_review: "Needs license check",
  verified: "License verified",
  needs_human_verification: "Needs verification",
  flagged: "Flagged",
  queued: "Queued",
  running: "Running",
  succeeded: "Succeeded",
  failed: "Failed",
  cancelled: "Cancelled",
};

const STEP_NAMES = ["Ideas", "Research", "Script", "Review", "Production"];

function canEditContent() {
  return currentPrincipal && (currentPrincipal.role === "admin" || currentPrincipal.role === "editor");
}

function isAdmin() {
  return currentPrincipal && currentPrincipal.role === "admin";
}

function getCookie(name) {
  const prefix = `${name}=`;
  for (const part of document.cookie.split(";")) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) {
      return decodeURIComponent(trimmed.slice(prefix.length));
    }
  }
  return "";
}

function statusLabel(value) {
  if (!value) return "";
  return STATUS_LABELS[value] || value.replaceAll("_", " ");
}

function formatErrorDetail(detail, status, fallback) {
  if (!detail) {
    if (status === 401) return "Session expired or unauthorized. Please sign in.";
    if (status >= 500) return "Server error while processing the request. Try again or check API logs.";
    return fallback;
  }
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    const parts = detail.map((entry) => {
      if (typeof entry === "string") return entry;
      if (entry && typeof entry === "object") {
        const loc = Array.isArray(entry.loc)
          ? entry.loc.filter((seg) => seg !== "body" && seg !== "query").join(".")
          : "";
        const msg = entry.msg || "Invalid value";
        return loc ? `${loc}: ${msg}` : msg;
      }
      return String(entry);
    });
    return parts.filter(Boolean).join("; ") || fallback;
  }
  if (typeof detail === "object" && detail.message) return String(detail.message);
  return fallback;
}

function showToast(message, error = false, action = null) {
  toastMessage.textContent = message;
  toastEl.classList.toggle("error", error);
  toastEl.setAttribute("role", error ? "alert" : "status");
  toastEl.setAttribute("aria-live", error ? "assertive" : "polite");

  if (action && action.label && typeof action.onClick === "function") {
    toastAction.textContent = action.label;
    toastAction.hidden = false;
    toastActionHandler = action.onClick;
  } else {
    toastAction.hidden = true;
    toastActionHandler = null;
  }

  toastEl.hidden = false;
  requestAnimationFrame(() => toastEl.classList.add("show"));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, error ? 8000 : action ? 7000 : 4000);
}

function hideToast() {
  clearTimeout(toastTimer);
  toastEl.classList.remove("show");
  setTimeout(() => {
    if (!toastEl.classList.contains("show")) {
      toastEl.hidden = true;
      toastAction.hidden = true;
      toastActionHandler = null;
    }
  }, 180);
}

function setFieldError(el, message = "") {
  if (!el) return;
  el.textContent = message;
  el.hidden = !message;
}

async function tryRefreshSession() {
  try {
    const res = await fetch("/api/v1/auth/refresh", {
      method: "POST",
      credentials: "same-origin",
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function api(path, options = {}, _retried = false) {
  const { skipAutoDisconnect = false, ...fetchOptions } = options;
  const method = (fetchOptions.method || "GET").toUpperCase();
  const headers = { ...(fetchOptions.headers || {}) };
  if (fetchOptions.body && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }
  if (["POST", "PUT", "PATCH", "DELETE"].includes(method)) {
    const csrf = getCookie("cos_csrf");
    if (csrf) headers["X-CSRF-Token"] = csrf;
  }

  let response;
  try {
    response = await fetch(path, {
      ...fetchOptions,
      method,
      headers,
      credentials: "same-origin",
    });
  } catch (err) {
    if (err.name === "AbortError") throw err;
    throw new Error("Could not reach the CreatorOS API. Check that the server is running.");
  }

  if (response.status === 401 && !_retried && !skipAutoDisconnect && !path.startsWith("/api/v1/auth/")) {
    const refreshed = await tryRefreshSession();
    if (refreshed) {
      return api(path, options, true);
    }
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const fallback = `Request failed (${response.status})`;
    const message = formatErrorDetail(data.detail, response.status, fallback);
    if (response.status === 401 && !skipAutoDisconnect) {
      signOutLocal("Session expired. Sign in again to continue.");
    }
    throw new Error(message);
  }
  return data;
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function setBusy(button, busy, label) {
  if (!button) return;
  const target = button.querySelector(".btn-label") || button;
  if (busy) {
    if (button.dataset.originalLabel === undefined) {
      button.dataset.originalLabel = target.textContent;
    }
    target.textContent = label || "Working…";
    button.disabled = true;
  } else {
    if (button.dataset.originalLabel !== undefined) {
      target.textContent = button.dataset.originalLabel;
      delete button.dataset.originalLabel;
    }
    button.disabled = false;
  }
}

function setWorkspaceEnabled(connected) {
  document.body.classList.toggle("is-connected", connected);
  connectionState.classList.toggle("connected", connected);
  connectionState.textContent = connected && currentPrincipal
    ? `${currentPrincipal.label} (${currentPrincipal.role})`
    : "Signed out";
  footerPrincipal.textContent = connected && currentPrincipal
    ? `Signed in as ${currentPrincipal.label}`
    : "";

  disconnectButton.hidden = !connected;
  openProvidersButton.hidden = !connected;
  openChannelsButton.hidden = !connected;
  openOpsButton.hidden = !connected;
  accessPanel.hidden = connected;

  adminUsersTabBtn.hidden = !isAdmin();
  adminKeysTabBtn.hidden = !isAdmin();

  const editable = connected && canEditContent();
  channelSelect.disabled = !connected;
  aiProviderSelect.disabled = !connected;
  manageProvidersButton.disabled = !editable;
  openProvidersButton.hidden = !editable;
  topicFormFields.disabled = !editable;
  topicView.disabled = !connected;
  refreshTopicsButton.disabled = !connected;
  topicSearch.disabled = !connected;
  stageFilter.disabled = !connected || topicView.value === "archived";
  topicSort.disabled = !connected;
  batchModeButton.disabled = !editable;
}

function updateStepper(topicData = null) {
  let activeStep = 1;
  let isArchived = false;
  let summary = currentPrincipal
    ? "Select or generate a topic candidate to begin research and scripting."
    : "Sign in to generate ideas, verify research, review scripts, and track asset licenses.";

  if (topicData && topicData.topic) {
    const topic = topicData.topic;
    const scripts = topicData.scripts || [];
    const projects = topicData.production_projects || [];
    const latestScript = scripts[0] || null;
    const latestProject = latestScript
      ? projects.find((p) => p.script_id === latestScript.id) || null
      : null;

    if (topic.status === "archived") {
      isArchived = true;
      activeStep = 0;
      summary = `${topic.title} — Archived (restore anytime to resume)`;
    } else if (latestProject || (latestScript && latestScript.status === "approved")) {
      activeStep = 5;
      summary = latestProject && latestProject.status === "ready_to_render"
        ? `${topic.title} — All scene assets verified (Ready to render)`
        : `${topic.title} — Production handoff & license verification`;
    } else if (latestScript && latestScript.status === "pending_review") {
      activeStep = 4;
      summary = `${topic.title} — Script awaiting your review`;
    } else if (latestScript && latestScript.status === "changes_requested") {
      activeStep = 3;
      summary = `${topic.title} — Ready to revise script from feedback`;
    } else if (topicData.research_brief) {
      activeStep = 2;
      summary = `${topic.title} — Verify research brief & draft script`;
    } else {
      activeStep = 1;
      summary = `${topic.title} — Idea ready for web research`;
    }
  }

  stepTrack.classList.toggle("archived-state", isArchived);
  for (const li of stepTrack.querySelectorAll(".step")) {
    const num = Number(li.dataset.step);
    li.classList.toggle("done", !isArchived && num < activeStep);
    li.classList.toggle("active", !isArchived && num === activeStep);
    if (!isArchived && num === activeStep) li.setAttribute("aria-current", "step");
    else li.removeAttribute("aria-current");
  }

  mobileStepReadout.textContent = isArchived
    ? "Archived idea"
    : `Step ${activeStep} of 5 · ${STEP_NAMES[activeStep - 1]}`;
  pipelineSummary.textContent = summary;
}

function stopActiveJobPolling() {
  clearInterval(activeJobPollTimer);
  clearInterval(aiTimerInterval);
  activeJobPollTimer = null;
  aiTimerInterval = null;
  activeJobId = null;
  activeJobLabel = "";
  sessionStorage.removeItem(ACTIVE_JOB_STORAGE_KEY);
  aiProgressBanner.hidden = true;
  if (canEditContent()) generateButton.disabled = false;
}

function startJobPolling(jobId, label, startedAtMs, meta = {}) {
  stopActiveJobPolling();
  activeJobId = jobId;
  activeJobLabel = label;
  sessionStorage.setItem(
    ACTIVE_JOB_STORAGE_KEY,
    JSON.stringify({ jobId, label, startedAtMs, ...meta })
  );

  aiProgressText.textContent = label;
  aiElapsed.textContent = `${Math.max(0, Math.floor((Date.now() - startedAtMs) / 1000))}s`;
  aiProgressBanner.hidden = false;
  cancelAiButton.disabled = false;
  generateButton.disabled = true;

  aiTimerInterval = setInterval(() => {
    const seconds = Math.max(0, Math.floor((Date.now() - startedAtMs) / 1000));
    aiElapsed.textContent = `${seconds}s`;
  }, 1000);

  const poll = async () => {
    if (!currentPrincipal || activeJobId !== jobId) return;
    try {
      const res = await api(`/api/v1/jobs/${encodeURIComponent(jobId)}`);
      const job = res.job;
      if (job.status === "queued" || job.status === "running") {
        aiProgressText.textContent = job.cancel_requested ? `${label} (cancelling…)` : label;
        return;
      }

      stopActiveJobPolling();
      if (job.status === "succeeded") {
        if (job.job_type === "topic_generate" && job.result?.topic_ids?.length) {
          selectedTopic = job.result.topic_ids[0];
          currentOffset = 0;
          await loadTopics();
          showToast(`${job.result.count || job.result.topic_ids.length} topic ideas added.`);
        } else if (job.job_type === "topic_research") {
          showToast("Research brief ready. Open citations and verify claims before production.");
          await Promise.all([openTopic(meta.topicId || selectedTopic, false), loadTopics()]);
        } else if (job.job_type === "script_create" || job.job_type === "script_revise") {
          showToast("Script draft ready for review.");
          await Promise.all([openTopic(meta.topicId || selectedTopic, false), loadTopics()]);
        } else if (job.job_type === "production_plan") {
          showToast("Scene plan ready. Add licensed asset sources for each scene.");
          await refreshCurrentTopicPreserveState();
        }
      } else if (job.status === "cancelled") {
        showToast("Job cancelled. No changes were saved.");
      } else {
        showToast(job.error_message || "AI job failed.", true);
      }
    } catch (err) {
      stopActiveJobPolling();
      showToast(err.message, true);
    }
  };

  activeJobPollTimer = setInterval(poll, 1500);
  poll();
}

async function runAiJob(label, path, payload = null, meta = {}) {
  if (activeJobId) {
    showToast("Another AI job is still running. Wait or cancel it first.", true);
    return null;
  }
  const idempotencyKey = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
  const bodyObj = payload ? { ...payload } : {};
  if (selectedProviderId) {
    bodyObj.provider_config_id = selectedProviderId;
  }
  const hasBody = Object.keys(bodyObj).length > 0;
  const res = await api(path, {
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey },
    body: hasBody ? JSON.stringify(bodyObj) : undefined,
  });
  if (res.job) {
    startJobPolling(res.job.id, label, Date.now(), meta);
  }
  return res;
}

function signOutLocal(reason = "") {
  stopActiveJobPolling();
  if (topicFetchController) topicFetchController.abort();
  clearTimeout(searchDebounceTimer);
  clearTimeout(arrowNavTimer);

  currentPrincipal = null;
  selectedChannel = "";
  selectedTopic = "";
  currentTopicData = null;
  allTopics = [];
  totalTopics = 0;
  currentOffset = 0;
  channelsById.clear();
  aiProviders = [];
  selectedProviderId = "";
  envFallbackModel = null;
  selectedBatchIds.clear();
  batchMode = false;
  batchModeButton.setAttribute("aria-pressed", "false");
  batchBar.hidden = true;
  topicPagination.hidden = true;

  loginPasswordInput.value = "";
  channelSelect.replaceChildren(element("option", "", "Sign in to load channels"));
  channelSelect.firstChild.value = "";
  channelHint.textContent = "Channel language and niche appear after signing in.";
  aiProviderSelect.replaceChildren(element("option", "", "Sign in to configure AI"));
  aiProviderSelect.firstChild.value = "";
  aiProviderHint.textContent = "Add OpenAI, Gemini, Claude, Ollama, or OpenAI-compatible keys.";
  topicCount.textContent = "0";
  setFieldError(connectError, "");
  setFieldError(topicFormError, "");

  setWorkspaceEnabled(false);
  renderDisconnectedEmptyBoard();
  clearDetailPanel();
  updateStepper(null);
  if (reason) showToast(reason, true);
}

function renderDisconnectedEmptyBoard() {
  topicList.replaceChildren();
  const empty = element("div", "empty-state");
  empty.innerHTML = `
    <span class="empty-orbit" aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75">
        <path d="M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.2 1 2v.3h6v-.3c0-.8.4-1.5 1-2A7 7 0 0 0 12 2Z" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>
    </span>
    <h3>Sign in to view your topic board</h3>
    <p>Sign in with your workspace email and password on the left to manage ideas, research, and scripts.</p>
  `;
  topicList.append(empty);
}

function clearDetailPanel() {
  detailContent.replaceChildren();
  detailEmptyState.hidden = false;
}

function applyChannelContext(channel, forceSync = false) {
  if (!channel) return;
  channelHint.textContent = `${(channel.language || "en").toUpperCase()} · ${channel.niche || "No niche configured"}`;
  if (forceSync || !dirtyNiche) nicheInput.value = channel.niche || "";
  if (forceSync || !dirtyAudience) audienceInput.value = channel.audience || "";
}

async function loadAiProviders() {
  const res = await api("/api/v1/ai-providers");
  aiProviders = (res.providers || []).filter((p) => p.is_active);
  aiProviderCatalog = res.catalog || {};
  envFallbackModel = res.env_fallback_configured ? res.env_fallback_model : null;

  aiProviderSelect.replaceChildren();
  if (aiProviders.length) {
    for (const p of aiProviders) {
      const opt = element(
        "option",
        "",
        `${p.display_name} (${p.provider} · ${p.model_name})${p.is_default ? " ★" : ""}`
      );
      opt.value = p.id;
      aiProviderSelect.append(opt);
    }
    if (!selectedProviderId || !aiProviders.some((p) => p.id === selectedProviderId)) {
      const def = aiProviders.find((p) => p.is_default) || aiProviders[0];
      selectedProviderId = def ? def.id : "";
    }
    aiProviderSelect.value = selectedProviderId;
    const active = aiProviders.find((p) => p.id === selectedProviderId);
    aiProviderHint.textContent = active
      ? `Using ${active.provider} · ${active.model_name} (${active.key_hint || "configured"})`
      : "Select an AI provider.";
  } else if (envFallbackModel) {
    selectedProviderId = "";
    const opt = element("option", "", `Server OpenAI (.env · ${envFallbackModel})`);
    opt.value = "";
    aiProviderSelect.append(opt);
    aiProviderHint.textContent = "Using server .env OpenAI key. Add Gemini, Claude, Ollama, or personal keys via Keys.";
  } else {
    selectedProviderId = "";
    const opt = element("option", "", "No AI provider configured");
    opt.value = "";
    aiProviderSelect.append(opt);
    aiProviderHint.textContent = "Click Keys to add an OpenAI, Gemini, Claude, Ollama, or OpenAI-compatible key.";
  }
}

async function hydrateWorkspace() {
  const me = await api("/api/v1/auth/me", { skipAutoDisconnect: true });
  currentPrincipal = me.principal;
  const [data] = await Promise.all([api("/api/v1/channels"), loadAiProviders()]);
  channelsById.clear();
  channelSelect.replaceChildren();
  for (const channel of data.channels) {
    channelsById.set(channel.id, channel);
    const option = element("option", "", channel.name);
    option.value = channel.id;
    channelSelect.append(option);
  }
  if (!data.channels.length) {
    setWorkspaceEnabled(true);
    updateStepper(null);
    showToast("No channels yet. Create one via Channels in the top bar.");
    return;
  }
  if (!selectedChannel || !channelsById.has(selectedChannel)) {
    selectedChannel = channelSelect.value;
  } else {
    channelSelect.value = selectedChannel;
  }
  dirtyNiche = false;
  dirtyAudience = false;
  applyChannelContext(channelsById.get(selectedChannel), true);
  setWorkspaceEnabled(true);
  updateStepper(null);
  await loadTopics();

  const savedJobRaw = sessionStorage.getItem(ACTIVE_JOB_STORAGE_KEY);
  if (savedJobRaw) {
    try {
      const saved = JSON.parse(savedJobRaw);
      if (saved && saved.jobId) {
        startJobPolling(saved.jobId, saved.label || "Resuming AI job…", saved.startedAtMs || Date.now(), saved);
      }
    } catch {
      sessionStorage.removeItem(ACTIVE_JOB_STORAGE_KEY);
    }
  }
}

async function signIn(event) {
  event.preventDefault();
  const email = loginEmailInput.value.trim();
  const password = loginPasswordInput.value;
  setFieldError(connectError, "");
  if (!email || !password) {
    setFieldError(connectError, "Enter both your workspace email and password.");
    return;
  }
  setBusy(connectButton, true, "Signing in…");
  try {
    await api("/api/v1/auth/login", {
      method: "POST",
      skipAutoDisconnect: true,
      body: JSON.stringify({ email, password }),
    });
    loginPasswordInput.value = "";
    await hydrateWorkspace();
    showToast("Signed in to CreatorOS Studio.");
  } catch (error) {
    currentPrincipal = null;
    setWorkspaceEnabled(false);
    setFieldError(connectError, error.message);
    showToast(error.message, true);
  } finally {
    setBusy(connectButton, false);
  }
}

function showTopicListSkeleton() {
  topicList.replaceChildren();
  for (let i = 0; i < 3; i += 1) {
    topicList.append(element("div", "skeleton-card"));
  }
}

async function loadTopics() {
  if (!currentPrincipal || !selectedChannel) return;
  showTopicListSkeleton();
  const params = new URLSearchParams({
    channel_id: selectedChannel,
    view: topicView.value,
    stage: topicView.value === "archived" ? "all" : stageFilter.value,
    q: topicSearch.value.trim(),
    sort: topicSort.value,
    limit: String(PAGE_LIMIT),
    offset: String(currentOffset),
  });
  const data = await api(`/api/v1/topics?${params.toString()}`);
  allTopics = data.topics || [];
  totalTopics = Number(data.total || 0);
  renderTopicsBoard();
}

function renderTopicsBoard() {
  const visible = allTopics;
  const visibleIds = new Set(visible.map((t) => t.id));
  for (const id of Array.from(selectedBatchIds)) {
    if (!visibleIds.has(id)) selectedBatchIds.delete(id);
  }

  topicCount.textContent = String(totalTopics);
  topicList.replaceChildren();

  const hasFilters = Boolean(topicSearch.value.trim()) || stageFilter.value !== "all";
  if (!visible.length && !hasFilters) {
    const empty = element("div", "empty-state");
    const isArchivedView = topicView.value === "archived";
    const title = isArchivedView ? "No archived ideas yet" : "No topic candidates yet";
    const copy = isArchivedView
      ? "Archived ideas appear here so you can restore them without losing research or scripts."
      : "Use Find an idea on the left to generate topic candidates for this channel.";
    empty.append(element("h3", "", title), element("p", "", copy));
    topicList.append(empty);
    selectedTopic = "";
    currentTopicData = null;
    clearDetailPanel();
    updateStepper(null);
    updateBatchBar();
    updatePagination();
    return;
  }

  if (!visible.length) {
    const empty = element("div", "empty-state");
    empty.append(
      element("h3", "", "No topics match your filters"),
      element("p", "", "Clear the search query or switch the stage filter to see your ideas.")
    );
    const clearBtn = element("button", "button button-outline", "Clear filters");
    clearBtn.type = "button";
    clearBtn.addEventListener("click", () => {
      topicSearch.value = "";
      stageFilter.value = "all";
      currentOffset = 0;
      loadTopics();
    });
    empty.append(clearBtn);
    topicList.append(empty);
    selectedTopic = "";
    currentTopicData = null;
    clearDetailPanel();
    updateStepper(null);
    updateBatchBar();
    updatePagination();
    return;
  }

  for (const topic of visible) {
    const row = element("div", "topic-row");
    if (batchMode) {
      const checkLabel = element("label", "batch-check-label");
      const check = element("input", "batch-check");
      check.type = "checkbox";
      check.checked = selectedBatchIds.has(topic.id);
      check.setAttribute("aria-label", `Select ${topic.title}`);
      check.addEventListener("change", () => {
        if (check.checked) selectedBatchIds.add(topic.id);
        else selectedBatchIds.delete(topic.id);
        updateBatchBar();
      });
      checkLabel.append(check);
      row.append(checkLabel);
    }

    const card = element("button", `topic-card${topic.id === selectedTopic ? " selected" : ""}`);
    card.type = "button";
    card.dataset.topicId = topic.id;
    card.setAttribute("aria-pressed", topic.id === selectedTopic ? "true" : "false");

    const top = element("div", "topic-card-top");
    const scoreText = topic.priority_score === null || topic.priority_score === undefined
      ? "Unscored"
      : `${Number(topic.priority_score).toFixed(1)} / 10`;
    top.append(
      element("span", "score", scoreText),
      element("span", `status-chip status-${topic.status}`, statusLabel(topic.status))
    );
    card.append(top, element("h3", "", topic.title), element("p", "", topic.angle));
    card.addEventListener("click", () => openTopic(topic.id, true));
    card.addEventListener("keydown", (event) => handleCardKeydown(event, card));
    row.append(card);
    topicList.append(row);
  }

  updateBatchBar();
  updatePagination();
  if (!selectedTopic || !visible.some((topic) => topic.id === selectedTopic)) {
    openTopic(visible[0].id, false);
  }
}

function updatePagination() {
  if (totalTopics <= PAGE_LIMIT) {
    topicPagination.hidden = true;
    return;
  }
  topicPagination.hidden = false;
  const start = currentOffset + 1;
  const end = Math.min(currentOffset + allTopics.length, totalTopics);
  paginationInfo.textContent = `${start}–${end} of ${totalTopics}`;
  prevPageButton.disabled = currentOffset <= 0;
  nextPageButton.disabled = currentOffset + PAGE_LIMIT >= totalTopics;
}

function handleCardKeydown(event, currentCard) {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  event.preventDefault();
  const cards = Array.from(topicList.querySelectorAll(".topic-card"));
  const index = cards.indexOf(currentCard);
  if (index === -1) return;
  const nextIndex = event.key === "ArrowDown" ? Math.min(cards.length - 1, index + 1) : Math.max(0, index - 1);
  const nextCard = cards[nextIndex];
  if (nextCard && nextCard !== currentCard) {
    nextCard.focus();
    clearTimeout(arrowNavTimer);
    arrowNavTimer = setTimeout(() => {
      openTopic(nextCard.dataset.topicId, false);
    }, 150);
  }
}

function updateBatchBar() {
  batchBar.hidden = !batchMode;
  if (!batchMode) return;
  const count = selectedBatchIds.size;
  batchCount.textContent = `${count} selected`;
  const showingArchived = topicView.value === "archived";
  batchArchiveButton.hidden = showingArchived;
  batchRestoreButton.hidden = !showingArchived && topicView.value !== "all";
  batchArchiveButton.disabled = count === 0;
  batchRestoreButton.disabled = count === 0;
  batchSelectAllButton.textContent = allTopics.length > 0 && count === allTopics.length ? "Clear all" : "Select all";
  batchSelectAllButton.disabled = allTopics.length === 0;
}

function captureDetailUiState() {
  const openDetails = new Set();
  detailContent.querySelectorAll("details").forEach((d, idx) => {
    if (d.open) openDetails.add(idx);
  });
  return {
    windowScrollY: window.scrollY,
    openDetails,
  };
}

function restoreDetailUiState(snapshot) {
  if (!snapshot) return;
  detailContent.querySelectorAll("details").forEach((d, idx) => {
    if (snapshot.openDetails.has(idx)) d.open = true;
  });
  window.scrollTo({ top: snapshot.windowScrollY, behavior: "instant" });
}

async function openTopic(topicId, userInitiated = false, preserveUiState = null) {
  if (!topicId) return;
  if (topicFetchController) topicFetchController.abort();
  const controller = new AbortController();
  topicFetchController = controller;

  if (!preserveUiState) {
    detailEmptyState.hidden = true;
    detailContent.replaceChildren(element("div", "detail-body", ""));
    detailContent.firstChild.append(element("div", "skeleton-card"));
  }

  try {
    const data = await api(`/api/v1/topics/${encodeURIComponent(topicId)}`, { signal: controller.signal });
    if (controller.signal.aborted) return;
    selectedTopic = data.topic.id;
    currentTopicData = data;
    syncSelectedTopicCards();
    renderDetail(data);
    updateStepper(data);
    if (preserveUiState) {
      restoreDetailUiState(preserveUiState);
    } else if (userInitiated && window.innerWidth < 1120) {
      detailPanel.scrollIntoView({ behavior: "smooth", block: "start" });
      detailPanel.focus({ preventScroll: true });
    }
  } catch (error) {
    if (error.name === "AbortError") return;
    if (currentTopicData) renderDetail(currentTopicData);
    else clearDetailPanel();
    showToast(error.message, true);
  } finally {
    if (topicFetchController === controller) topicFetchController = null;
  }
}

async function refreshCurrentTopicPreserveState() {
  if (!selectedTopic) return;
  const snapshot = captureDetailUiState();
  await openTopic(selectedTopic, false, snapshot);
}

function syncSelectedTopicCards() {
  for (const card of topicList.querySelectorAll(".topic-card")) {
    const isSelected = card.dataset.topicId === selectedTopic;
    card.classList.toggle("selected", isSelected);
    card.setAttribute("aria-pressed", isSelected ? "true" : "false");
  }
}

function formatDuration(seconds) {
  if (!seconds || seconds <= 0) return "";
  if (seconds < 60) return `${seconds}s`;
  const mins = Math.floor(seconds / 60);
  const rem = seconds % 60;
  return rem ? `${mins}m ${rem}s` : `${mins}m`;
}

function countWords(text) {
  if (!text) return 0;
  return text.trim().split(/\s+/).filter(Boolean).length;
}

function wireDrawerDismiss(drawer, triggerBtn, onClose) {
  drawer.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      onClose();
      if (triggerBtn) triggerBtn.focus();
    }
  });
}

function renderDetail(data) {
  detailEmptyState.hidden = true;
  detailContent.replaceChildren();

  const topic = data.topic;
  const head = element("div", "detail-head");
  const headTop = element("div", "detail-head-top");
  const metaRow = element("div", "detail-meta-row");
  metaRow.append(element("span", `status-chip status-${topic.status}`, statusLabel(topic.status)));
  if (topic.priority_score !== null && topic.priority_score !== undefined) {
    metaRow.append(element("span", "score", `Priority ${Number(topic.priority_score).toFixed(1)} / 10`));
  }

  const headActions = element("div", "detail-head-actions");
  const backBtn = element("button", "button button-quiet back-to-board", "Back to topics");
  backBtn.type = "button";
  backBtn.addEventListener("click", () => {
    boardColumn.scrollIntoView({ behavior: "smooth", block: "start" });
    const firstSelected = topicList.querySelector(".topic-card.selected") || topicList.querySelector(".topic-card");
    if (firstSelected) firstSelected.focus({ preventScroll: true });
  });
  headActions.append(backBtn);

  if (canEditContent()) {
    const archiveButton = element(
      "button",
      "button button-outline",
      topic.status === "archived" ? "Restore idea" : "Archive idea"
    );
    archiveButton.type = "button";
    archiveButton.addEventListener("click", () => updateTopicArchive(topic.id, topic.status === "archived", archiveButton));
    headActions.append(archiveButton);
  }
  headTop.append(metaRow, headActions);
  head.append(headTop, element("h2", "", topic.title), element("p", "detail-angle", topic.angle));
  detailContent.append(head);

  const body = element("div", "detail-body");

  // Section 1: Promise & Rationale
  const promiseSection = element("section", "detail-section");
  promiseSection.append(
    element("h3", "", "Viewer promise"),
    element("p", "", topic.audience_promise || "No audience promise provided.")
  );
  if (topic.rationale) {
    const rationaleBox = element("div", "rationale-box");
    rationaleBox.append(element("strong", "", "Why this idea scored well"), element("p", "", topic.rationale));
    promiseSection.append(rationaleBox);
  }
  body.append(promiseSection);

  // Section 2: Research Brief
  const research = data.research_brief;
  const researchSection = element("section", "detail-section");
  const researchHeader = element("div", "detail-section-head");
  researchHeader.append(element("h3", "", research ? "Research brief" : "Research this idea"));

  const researchButton = element("button", "button button-outline", research ? "Refresh research" : "Generate research");
  researchButton.type = "button";
  researchButton.disabled = !canEditContent() || topic.status === "archived";
  researchSection.append(researchHeader);

  if (research) {
    if (canEditContent() && topic.status !== "archived") {
      researchButton.setAttribute("aria-expanded", "false");
      const refreshConfirm = element("div", "inline-confirm");
      refreshConfirm.hidden = true;
      const confirmCopy = element("p", "", "Queue a new web-searched brief? This creates a new research snapshot.");
      const confirmActions = element("div", "inline-confirm-actions");
      const confirmYes = element("button", "button button-warn", "Confirm refresh");
      confirmYes.type = "button";
      const confirmNo = element("button", "button button-quiet", "Cancel");
      confirmNo.type = "button";
      confirmActions.append(confirmYes, confirmNo);
      refreshConfirm.append(confirmCopy, confirmActions);

      const closeConfirm = () => {
        refreshConfirm.hidden = true;
        researchButton.setAttribute("aria-expanded", "false");
      };
      researchButton.addEventListener("click", () => {
        const opening = refreshConfirm.hidden;
        refreshConfirm.hidden = !opening;
        researchButton.setAttribute("aria-expanded", opening ? "true" : "false");
        if (opening) confirmNo.focus();
      });
      confirmNo.addEventListener("click", () => {
        closeConfirm();
        researchButton.focus();
      });
      confirmYes.addEventListener("click", () => {
        closeConfirm();
        runTopicAction("research", confirmYes);
      });
      wireDrawerDismiss(refreshConfirm, researchButton, closeConfirm);

      researchHeader.append(researchButton);
      researchSection.append(refreshConfirm);
    }

    const fcRow = element("div", "detail-head-actions inline-action-gap");
    fcRow.append(
      element(
        "span",
        `status-chip status-${research.fact_check_status === "verified" ? "verified" : research.fact_check_status === "flagged" ? "rejected" : "needs_review"}`,
        `Fact-check: ${statusLabel(research.fact_check_status)}`
      )
    );
    if (research.verified_by) {
      fcRow.append(element("span", "microcopy", `Checked by ${research.verified_by}`));
    }
    const verifyBriefBtn = element("button", "button button-approve", "Mark facts verified");
    verifyBriefBtn.type = "button";
    verifyBriefBtn.hidden = research.fact_check_status === "verified";
    verifyBriefBtn.addEventListener("click", () => updateResearchVerification(research.id, "verified", verifyBriefBtn));

    const flagBriefBtn = element("button", "button button-warn", "Flag for check");
    flagBriefBtn.type = "button";
    flagBriefBtn.hidden = research.fact_check_status === "flagged";
    flagBriefBtn.addEventListener("click", () => updateResearchVerification(research.id, "flagged", flagBriefBtn));
    fcRow.append(verifyBriefBtn, flagBriefBtn);
    researchSection.append(fcRow);

    researchSection.append(element("h4", "", "Summary"), element("p", "", research.summary));

    if (research.key_facts?.length) {
      researchSection.append(element("h4", "", "Key facts to check"));
      const facts = element("ul", "fact-list");
      for (const fact of research.key_facts) {
        const li = element("li");
        li.append(document.createTextNode(fact.claim));
        const meta = element("span", "fact-meta");
        meta.append(element("span", "status-chip", `${fact.confidence} confidence`));
        if (fact.verification_needed) {
          meta.append(element("span", "status-chip status-needs_review", "Verify"));
        }
        li.append(meta);
        if (fact.suggested_primary_source) {
          li.append(element("span", "fact-source", `Suggested primary source: ${fact.suggested_primary_source}`));
        }
        facts.append(li);
      }
      researchSection.append(facts);
    }

    const citationsSection = element("div", "citation-group");
    citationsSection.append(element("h4", "", "Sources cited in research"));
    if (research.citations?.length) {
      const citations = element("ul", "citation-list");
      for (const citation of research.citations) {
        try {
          const url = new URL(citation.url);
          if (url.protocol !== "https:" && url.protocol !== "http:") continue;
          const item = element("li");
          const link = element("a", "", citation.title || url.hostname);
          link.href = url.href;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          item.append(link, element("span", "citation-domain", url.hostname));
          citations.append(item);
        } catch {
          // Ignore malformed URLs
        }
      }
      if (citations.children.length) citationsSection.append(citations);
      else citationsSection.append(element("p", "microcopy", "No safe clickable sources were returned."));
    } else {
      citationsSection.append(element("p", "microcopy", "No clickable citations were attached. Follow the source leads below and verify claims directly."));
    }
    researchSection.append(citationsSection);

    if (research.source_leads?.length) {
      researchSection.append(element("h4", "", "Follow-up source leads"));
      const leads = element("ul", "lead-list");
      for (const lead of research.source_leads) {
        const item = element("li", "lead-row");
        const textWrap = element("div", "lead-text");
        textWrap.append(
          element("strong", "", lead.publisher_or_institution),
          document.createTextNode(` — ${lead.search_query}. ${lead.why_relevant}`)
        );
        const copyBtn = element("button", "button button-quiet", "Copy query");
        copyBtn.type = "button";
        copyBtn.addEventListener("click", async () => {
          try {
            await navigator.clipboard.writeText(lead.search_query);
            showToast("Search query copied.");
          } catch {
            showToast("Copy failed—select and copy manually.", true);
          }
        });
        item.append(textWrap, copyBtn);
        leads.append(item);
      }
      researchSection.append(leads);
    }

    if (research.uncertainty_notes?.length) {
      researchSection.append(
        element("h4", "", "Uncertainty notes"),
        element("p", "microcopy", research.uncertainty_notes.join(" · "))
      );
    }
  } else {
    researchButton.addEventListener("click", () => runTopicAction("research", researchButton));
    if (canEditContent() && topic.status !== "archived") researchHeader.append(researchButton);
    researchSection.append(
      element("p", "", "Generate a web-researched brief with key claims, cited pages, and follow-up leads before drafting a script.")
    );
  }
  body.append(researchSection);

  // Section 3: Script Drafts
  const scriptsSection = element("section", "detail-section");
  const scriptsHeader = element("div", "detail-section-head");
  scriptsHeader.append(element("h3", "", `Script drafts (${data.scripts.length})`));
  if (canEditContent() && topic.status !== "archived") {
    const scriptButton = element("button", "button button-accent", "Draft a script");
    scriptButton.type = "button";
    scriptButton.disabled = !research;
    scriptButton.title = research ? "Queue a review-ready draft" : "Generate research first";
    scriptButton.addEventListener("click", () => runTopicAction("script", scriptButton));
    scriptsHeader.append(scriptButton);
  }
  scriptsSection.append(scriptsHeader);

  if (!data.scripts.length) {
    scriptsSection.append(element("p", "", "No script drafts yet. Complete web research first, then draft a script for human review."));
  } else {
    const projectsByScript = new Map((data.production_projects || []).map((project) => [project.script_id, project]));
    data.scripts.forEach((script, index) => {
      const versionNumber = script.version_number || (data.scripts.length - index);
      scriptsSection.append(renderScript(script, projectsByScript.get(script.id), versionNumber, index === 0));
    });
  }
  body.append(scriptsSection);
  detailContent.append(body);
}

function renderScript(script, productionProject, versionNumber, isLatest) {
  const card = element("article", "script-card");
  const top = element("div", "script-top");
  const titleWrap = element("div", "script-title-wrap");
  titleWrap.append(element("h4", "", `Draft ${versionNumber}${isLatest ? " (Latest)" : ""} · ${script.title}`));

  const badges = element("div", "script-badges");
  badges.append(element("span", `status-chip status-${script.status}`, statusLabel(script.status)));
  const durationLabel = formatDuration(script.estimated_duration_seconds);
  const wordCount = countWords(script.narration);
  if (durationLabel) badges.append(element("span", "duration", `${durationLabel} · ${wordCount} words`));
  else if (wordCount) badges.append(element("span", "duration", `${wordCount} words`));
  if (script.approved_by) badges.append(element("span", "duration", `Approved by ${script.approved_by}`));
  titleWrap.append(badges);

  top.append(titleWrap);
  card.append(top, element("p", "script-hook", `Hook: “${script.hook}”`));

  if (script.outline?.length) {
    const outline = element("details");
    const list = element("ol", "fact-list");
    for (const section of script.outline) list.append(element("li", "", `${section.heading} — ${section.purpose}`));
    outline.append(element("summary", "", `View outline (${script.outline.length} sections)`), list);
    card.append(outline);
  }

  const narrationDetails = element("details");
  const shouldAutoOpenNarration = isLatest && script.status !== "changes_requested" && !productionProject;
  if (shouldAutoOpenNarration) narrationDetails.open = true;
  narrationDetails.append(
    element("summary", "", "Read full narration"),
    element("p", "narration", script.narration)
  );
  card.append(narrationDetails);

  if (script.visual_directions?.length) {
    const visuals = element("details");
    const list = element("ul", "fact-list");
    for (const direction of script.visual_directions) {
      list.append(element("li", "", `${direction.section}: ${direction.visual}`));
    }
    visuals.append(element("summary", "", `Visual directions (${script.visual_directions.length})`), list);
    card.append(visuals);
  }

  const exportRow = element("div", "export-row");
  const mdLink = element("a", "button button-quiet", "Export Markdown");
  mdLink.href = `/api/v1/scripts/${encodeURIComponent(script.id)}/export?format=md`;
  const jsonLink = element("a", "button button-quiet", "Export JSON");
  jsonLink.href = `/api/v1/scripts/${encodeURIComponent(script.id)}/export?format=json`;
  exportRow.append(mdLink, jsonLink);

  if (canEditContent() && ["draft", "pending_review", "changes_requested"].includes(script.status)) {
    const editBtn = element("button", "button button-outline", "Edit draft");
    editBtn.type = "button";
    const editBox = element("div", "script-edit-box");
    editBox.hidden = true;

    const titleLbl = element("label", "", "Title");
    const titleInp = element("input");
    titleInp.value = script.title;
    titleLbl.htmlFor = `edit-title-${script.id}`;
    titleInp.id = `edit-title-${script.id}`;

    const hookLbl = element("label", "", "Hook");
    const hookInp = element("textarea");
    hookInp.rows = 2;
    hookInp.value = script.hook;
    hookLbl.htmlFor = `edit-hook-${script.id}`;
    hookInp.id = `edit-hook-${script.id}`;

    const narLbl = element("label", "", "Narration");
    const narInp = element("textarea");
    narInp.rows = 8;
    narInp.value = script.narration;
    narLbl.htmlFor = `edit-nar-${script.id}`;
    narInp.id = `edit-nar-${script.id}`;

    const saveRow = element("div", "inline-confirm-actions inline-action-gap");
    const saveBtn = element("button", "button button-accent", "Save edits");
    saveBtn.type = "button";
    const cancelEditBtn = element("button", "button button-quiet", "Cancel");
    cancelEditBtn.type = "button";

    editBtn.addEventListener("click", () => {
      editBox.hidden = !editBox.hidden;
    });
    cancelEditBtn.addEventListener("click", () => {
      editBox.hidden = true;
    });
    saveBtn.addEventListener("click", async () => {
      setBusy(saveBtn, true, "Saving…");
      try {
        await api(`/api/v1/scripts/${encodeURIComponent(script.id)}`, {
          method: "PATCH",
          body: JSON.stringify({
            title: titleInp.value.trim(),
            hook: hookInp.value.trim(),
            narration: narInp.value.trim(),
          }),
        });
        await refreshCurrentTopicPreserveState();
        showToast("Script edits saved.");
      } catch (err) {
        showToast(err.message, true);
      } finally {
        setBusy(saveBtn, false);
      }
    });

    saveRow.append(saveBtn, cancelEditBtn);
    editBox.append(titleLbl, titleInp, hookLbl, hookInp, narLbl, narInp, saveRow);
    exportRow.append(editBtn);
    card.append(exportRow, editBox);
  } else {
    card.append(exportRow);
  }

  if (script.status === "pending_review") {
    const actions = element("div", "review-actions");
    const approveBtn = element("button", "button button-approve", "Approve draft");
    approveBtn.type = "button";
    approveBtn.setAttribute("aria-expanded", "false");
    const changesBtn = element("button", "button button-warn", "Request changes");
    changesBtn.type = "button";
    changesBtn.setAttribute("aria-expanded", "false");
    actions.append(approveBtn, changesBtn);
    card.append(actions);

    const reviewDrawer = element("div", "inline-review-panel");
    reviewDrawer.hidden = true;
    card.append(reviewDrawer);

    let lastTrigger = null;
    const closeReviewDrawer = () => {
      reviewDrawer.hidden = true;
      approveBtn.setAttribute("aria-expanded", "false");
      changesBtn.setAttribute("aria-expanded", "false");
    };

    wireDrawerDismiss(reviewDrawer, null, () => {
      closeReviewDrawer();
      if (lastTrigger) lastTrigger.focus();
    });

    approveBtn.addEventListener("click", () => {
      lastTrigger = approveBtn;
      reviewDrawer.replaceChildren();
      reviewDrawer.hidden = false;
      approveBtn.setAttribute("aria-expanded", "true");
      changesBtn.setAttribute("aria-expanded", "false");
      reviewDrawer.append(
        element("p", "", "Approve this draft for production handoff? This moves the script forward locally and does not publish anything to YouTube.")
      );
      const row = element("div", "inline-confirm-actions");
      const confirmBtn = element("button", "button button-approve", "Confirm approval");
      confirmBtn.type = "button";
      const cancelBtn = element("button", "button button-quiet", "Cancel");
      cancelBtn.type = "button";
      confirmBtn.addEventListener("click", () => submitScriptReview(script.id, "approve", "", confirmBtn));
      cancelBtn.addEventListener("click", () => {
        closeReviewDrawer();
        approveBtn.focus();
      });
      row.append(confirmBtn, cancelBtn);
      reviewDrawer.append(row);
      cancelBtn.focus();
    });

    changesBtn.addEventListener("click", () => {
      lastTrigger = changesBtn;
      reviewDrawer.replaceChildren();
      reviewDrawer.hidden = false;
      changesBtn.setAttribute("aria-expanded", "true");
      approveBtn.setAttribute("aria-expanded", "false");

      const textareaId = `revision-notes-${script.id}`;
      const label = element("label", "", "What should change in the next draft?");
      label.htmlFor = textareaId;
      const textarea = element("textarea");
      textarea.id = textareaId;
      textarea.rows = 3;
      textarea.maxLength = 4000;
      textarea.placeholder = "Describe pacing, facts, structure, or hook edits…";
      textarea.value = revisionDrafts.get(script.id) || "";
      textarea.addEventListener("input", () => {
        revisionDrafts.set(script.id, textarea.value);
      });

      const err = element("p", "field-error");
      err.setAttribute("role", "alert");
      err.hidden = true;

      const row = element("div", "inline-confirm-actions inline-action-gap");
      const submitBtn = element("button", "button button-warn", "Submit change request");
      submitBtn.type = "button";
      const cancelBtn = element("button", "button button-quiet", "Cancel");
      cancelBtn.type = "button";
      submitBtn.addEventListener("click", () => {
        const notes = textarea.value.trim();
        if (!notes) {
          setFieldError(err, "Enter specific revision notes so the next draft knows what to fix.");
          textarea.focus();
          return;
        }
        setFieldError(err, "");
        submitScriptReview(script.id, "request-changes", notes, submitBtn);
      });
      cancelBtn.addEventListener("click", () => {
        closeReviewDrawer();
        changesBtn.focus();
      });
      row.append(submitBtn, cancelBtn);
      reviewDrawer.append(label, textarea, err, row);
      textarea.focus();
    });
  } else if (script.status === "changes_requested") {
    if (script.revision_notes) {
      card.append(element("p", "script-hook", `Revision notes: ${script.revision_notes}`));
    }
    if (isLatest && canEditContent()) {
      const reviseBtn = element("button", "button button-outline", "Draft revision from feedback");
      reviseBtn.type = "button";
      reviseBtn.addEventListener("click", () => reviseScript(script.id, reviseBtn));
      card.append(element("p", "microcopy", "Your feedback is saved with this draft."), reviseBtn);
    } else if (!isLatest) {
      card.append(element("p", "microcopy", "Superseded by a newer draft above."));
    }
  } else if (script.status === "approved") {
    card.append(element("p", "microcopy", "Approved for production planning. Nothing is published automatically."));
    if (productionProject) {
      card.append(renderProductionProject(productionProject));
    } else if (canEditContent()) {
      const startBtn = element("button", "button button-accent", "Start production handoff");
      startBtn.type = "button";
      startBtn.addEventListener("click", () => startProductionHandoff(script.id, startBtn));
      card.append(startBtn);
    }
  }

  return card;
}

function renderProductionProject(project) {
  const section = element("section", "production-project");
  const heading = element("div", "production-heading");
  heading.append(
    element("h4", "", "Production handoff"),
    element("span", `status-chip status-${project.status}`, statusLabel(project.status))
  );
  section.append(heading);

  const shots = project.shot_plan || [];
  if (!shots.length) {
    section.append(element("p", "microcopy", "Generate a scene-by-scene shot plan from this approved script. It suggests visuals only and does not download or license media."));
    if (canEditContent()) {
      const planButton = element("button", "button button-outline", "Generate scene plan");
      planButton.type = "button";
      planButton.addEventListener("click", () => generateShotPlan(project.id, planButton));
      section.append(planButton);
    }
    return section;
  }

  const assets = project.assets || [];
  const assetsByScene = new Map();
  const verifiedScenes = new Set();
  let unverifiedCount = 0;
  for (const asset of assets) {
    assetsByScene.set(asset.scene_number, (assetsByScene.get(asset.scene_number) || 0) + 1);
    if (asset.license_status === "verified") verifiedScenes.add(asset.scene_number);
    else unverifiedCount += 1;
  }

  const coveredCount = shots.filter((_, idx) => verifiedScenes.has(idx + 1)).length;
  const allReady = project.status === "ready_to_render" || (assets.length > 0 && unverifiedCount === 0 && coveredCount === shots.length);
  const coverageBanner = element(
    "p",
    `coverage-banner${allReady ? " ready" : ""}`,
    allReady
      ? `All ${shots.length} scenes have verified assets — Ready to render.`
      : `${coveredCount} of ${shots.length} scenes verified${unverifiedCount ? ` · ${unverifiedCount} asset${unverifiedCount > 1 ? "s" : ""} still need review` : ""}`
  );
  section.append(coverageBanner);

  const manifestRow = element("div", "export-row");
  const csvLink = element("a", "button button-quiet", "Export manifest (CSV)");
  csvLink.href = `/api/v1/video-projects/${encodeURIComponent(project.id)}/manifest?format=csv`;
  const jsonLink = element("a", "button button-quiet", "Export manifest (JSON)");
  jsonLink.href = `/api/v1/video-projects/${encodeURIComponent(project.id)}/manifest?format=json`;
  manifestRow.append(csvLink, jsonLink);
  section.append(manifestRow);

  let assetFormRefs = null;
  const list = element("ol", "shot-list");
  shots.forEach((shot, index) => {
    const sceneNum = index + 1;
    const item = element("li", "shot-item");
    const top = element("div", "shot-item-top");
    top.append(
      element("strong", "", `Scene ${sceneNum} · ${shot.section}`),
      element("span", "duration", `${shot.duration_seconds}s`)
    );
    item.append(top, element("p", "", shot.visual_brief), element("p", "shot-cue", `Narration cue: ${shot.narration_cue}`));
    if (shot.on_screen_text?.length) {
      item.append(element("p", "shot-cue", `On-screen text: ${shot.on_screen_text.join(" · ")}`));
    }

    const footer = element("div", "shot-footer");
    const badges = element("div", "script-badges");
    const sceneCount = assetsByScene.get(sceneNum) || 0;
    const sceneVerified = verifiedScenes.has(sceneNum);
    badges.append(
      element("span", "status-chip", `Suggested: ${shot.suggested_asset_type.replaceAll("_", " ")}`),
      element(
        "span",
        `status-chip ${sceneVerified ? "status-verified" : "status-needs_review"}`,
        sceneVerified ? `Verified (${sceneCount})` : sceneCount ? `${sceneCount} pending` : "Needs asset"
      )
    );
    footer.append(badges);
    if (canEditContent()) {
      const quickAddBtn = element("button", "button button-quiet", `Add asset for Scene ${sceneNum}`);
      quickAddBtn.type = "button";
      quickAddBtn.addEventListener("click", () => {
        if (!assetFormRefs) return;
        assetFormRefs.scene.value = String(sceneNum);
        if ([...assetFormRefs.assetType.options].some((o) => o.value === shot.suggested_asset_type)) {
          assetFormRefs.assetType.value = shot.suggested_asset_type;
        }
        assetFormRefs.updateTargetBanner();
        assetFormRefs.saveDraft();
        assetFormRefs.sourceUrl.scrollIntoView({ behavior: "smooth", block: "center" });
        assetFormRefs.sourceUrl.focus();
      });
      footer.append(quickAddBtn);
    }
    item.append(footer);
    list.append(item);
  });
  section.append(list);

  section.append(element("h4", "asset-heading", `Tracked assets (${assets.length})`));
  if (assets.length) {
    const assetList = element("ul", "asset-list");
    for (const asset of assets) {
      const item = element("li", "asset-item");
      const topRow = element("div", "asset-item-top");
      const details = element("div", "asset-description");
      details.append(element("strong", "", `Scene ${asset.scene_number} · ${asset.asset_type.replaceAll("_", " ")}`));
      const source = element("a", "asset-source", asset.source_url);
      source.href = asset.source_url;
      source.target = "_blank";
      source.rel = "noopener noreferrer";
      details.append(
        source,
        element(
          "span",
          "asset-meta",
          `${asset.creator} · ${asset.license_name}${asset.attribution ? ` · ${asset.attribution}` : ""}${asset.license_expires_at ? ` · expires ${asset.license_expires_at}` : ""}${asset.license_checked_by ? ` · checked by ${asset.license_checked_by}` : ""}`
        )
      );
      const status = element("span", `status-chip status-${asset.license_status}`, statusLabel(asset.license_status));
      topRow.append(details, status);
      item.append(topRow);

      const actionRow = element("div", "asset-actions");
      const confirmSlot = element("div", "inline-confirm");
      confirmSlot.hidden = true;

      if (asset.license_status === "needs_review") {
        const verifyBtn = element("button", "button button-approve", "Verify license…");
        verifyBtn.type = "button";
        verifyBtn.setAttribute("aria-expanded", "false");
        const rejectBtn = element("button", "button button-warn", "Reject");
        rejectBtn.type = "button";
        rejectBtn.setAttribute("aria-expanded", "false");

        const resetAssetExpanded = () => {
          verifyBtn.setAttribute("aria-expanded", "false");
          rejectBtn.setAttribute("aria-expanded", "false");
        };

        verifyBtn.addEventListener("click", () => {
          resetAssetExpanded();
          verifyBtn.setAttribute("aria-expanded", "true");
          showAssetConfirm(
            confirmSlot,
            "Confirm you opened the source URL and verified usage + attribution terms?",
            "Confirm verified",
            "button-approve",
            verifyBtn,
            resetAssetExpanded,
            (btn) => verifyAssetLicense(asset.id, btn)
          );
        });
        rejectBtn.addEventListener("click", () => {
          resetAssetExpanded();
          rejectBtn.setAttribute("aria-expanded", "true");
          showAssetConfirm(
            confirmSlot,
            "Mark this asset license as rejected?",
            "Confirm reject",
            "button-warn",
            rejectBtn,
            resetAssetExpanded,
            (btn) => rejectAssetLicense(asset.id, btn)
          );
        });
        actionRow.append(verifyBtn, rejectBtn);
        if (canEditContent()) {
          const removeBtn = element("button", "button button-danger", "Remove");
          removeBtn.type = "button";
          removeBtn.setAttribute("aria-expanded", "false");
          removeBtn.addEventListener("click", () => {
            resetAssetExpanded();
            removeBtn.setAttribute("aria-expanded", "true");
            showAssetConfirm(
              confirmSlot,
              "Remove this asset entry from the scene plan?",
              "Confirm remove",
              "button-danger",
              removeBtn,
              () => removeBtn.setAttribute("aria-expanded", "false"),
              (btn) => deleteProjectAsset(asset.id, btn)
            );
          });
          actionRow.append(removeBtn);
        }
      } else {
        const reopenBtn = element("button", "button button-outline", "Reopen review");
        reopenBtn.type = "button";
        reopenBtn.addEventListener("click", () => reopenAssetLicense(asset.id, reopenBtn));
        actionRow.append(reopenBtn);
        if (asset.license_status === "rejected" && canEditContent()) {
          const removeBtn = element("button", "button button-danger", "Remove");
          removeBtn.type = "button";
          removeBtn.setAttribute("aria-expanded", "false");
          removeBtn.addEventListener("click", () => {
            removeBtn.setAttribute("aria-expanded", "true");
            showAssetConfirm(
              confirmSlot,
              "Remove this rejected asset entry?",
              "Confirm remove",
              "button-danger",
              removeBtn,
              () => removeBtn.setAttribute("aria-expanded", "false"),
              (btn) => deleteProjectAsset(asset.id, btn)
            );
          });
          actionRow.append(removeBtn);
        }
      }

      item.append(actionRow, confirmSlot);
      assetList.append(item);
    }
    section.append(assetList);
  } else {
    section.append(element("p", "microcopy", "No asset sources recorded yet."));
  }

  section.append(element("p", "microcopy", "Open each source URL and confirm license scope, attribution, and expiry terms before marking it verified."));
  if (canEditContent()) {
    const builtForm = renderAssetForm(project, shots);
    assetFormRefs = builtForm.refs;
    section.append(builtForm.form);
  }
  return section;
}

function showAssetConfirm(container, message, confirmLabel, buttonClass, triggerBtn, onReset, onConfirm) {
  container.replaceChildren();
  container.hidden = false;
  container.append(element("p", "", message));
  const actions = element("div", "inline-confirm-actions");
  const yes = element("button", `button ${buttonClass}`, confirmLabel);
  yes.type = "button";
  const cancel = element("button", "button button-quiet", "Cancel");
  cancel.type = "button";

  const close = () => {
    container.hidden = true;
    onReset();
  };

  yes.addEventListener("click", () => onConfirm(yes));
  cancel.addEventListener("click", () => {
    close();
    triggerBtn.focus();
  });
  wireDrawerDismiss(container, triggerBtn, close);

  actions.append(yes, cancel);
  container.append(actions);
  cancel.focus();
}

function renderAssetForm(project, shots) {
  const form = element("form", "asset-form");
  form.noValidate = true;
  form.append(element("h4", "", "Record an asset source"));
  const targetBanner = element("p", "target-scene-banner");
  form.append(targetBanner);

  const fields = element("div", "asset-form-grid");
  const draft = assetDrafts.get(project.id) || {};
  const field = (title, control, required = false) => {
    const wrapper = element("label", "asset-field");
    const labelSpan = element("span", "");
    labelSpan.append(document.createTextNode(title));
    if (required) {
      labelSpan.append(document.createTextNode(" "));
      labelSpan.append(element("span", "req-mark", "*"));
    }
    wrapper.append(labelSpan, control);
    fields.append(wrapper);
  };

  const scene = element("select");
  shots.forEach((shot, index) => {
    const option = element("option", "", `Scene ${index + 1} · ${shot.section}`);
    option.value = String(index + 1);
    scene.append(option);
  });
  if (draft.scene_number) scene.value = String(draft.scene_number);
  field("Scene", scene, true);

  const assetType = element("select");
  for (const type of ["video", "image", "audio", "music", "graphic", "screen_recording", "animation", "other"]) {
    const option = element("option", "", type.replaceAll("_", " "));
    option.value = type;
    assetType.append(option);
  }
  if (draft.asset_type) assetType.value = draft.asset_type;
  field("Asset type", assetType, true);

  const sourceUrl = element("input");
  sourceUrl.type = "url";
  sourceUrl.required = true;
  sourceUrl.placeholder = "https://pexels.com/…";
  sourceUrl.value = draft.source_url || "";
  field("Source URL", sourceUrl, true);

  const creator = element("input");
  creator.required = true;
  creator.maxLength = 500;
  creator.placeholder = "Creator, studio, or publisher";
  creator.value = draft.creator || "";
  field("Creator", creator, true);

  const license = element("input");
  license.required = true;
  license.maxLength = 500;
  license.placeholder = "e.g. CC BY 4.0, Pexels License, Paid Standard";
  license.value = draft.license_name || "";
  field("License terms", license, true);

  const attribution = element("input");
  attribution.maxLength = 2000;
  attribution.placeholder = "Required credit text, if any";
  attribution.value = draft.attribution || "";
  field("Attribution", attribution);

  const expiry = element("input");
  expiry.type = "date";
  expiry.value = draft.license_expires_at || "";
  field("License expiry (optional)", expiry);

  const updateTargetBanner = () => {
    const selectedText = scene.options[scene.selectedIndex]?.textContent || `Scene ${scene.value}`;
    targetBanner.textContent = `Adding asset for ${selectedText}`;
  };
  updateTargetBanner();

  const saveDraft = () => {
    assetDrafts.set(project.id, {
      scene_number: scene.value,
      asset_type: assetType.value,
      source_url: sourceUrl.value,
      creator: creator.value,
      license_name: license.value,
      attribution: attribution.value,
      license_expires_at: expiry.value,
    });
  };

  scene.addEventListener("change", updateTargetBanner);
  for (const control of [scene, assetType, sourceUrl, creator, license, attribution, expiry]) {
    control.addEventListener("input", saveDraft);
    control.addEventListener("change", saveDraft);
  }

  form.append(fields);
  const errorBox = element("p", "field-error");
  errorBox.setAttribute("role", "alert");
  errorBox.hidden = true;
  form.append(errorBox);

  const submit = element("button", "button button-accent", "Record asset source");
  submit.type = "submit";
  form.append(submit);

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const urlVal = sourceUrl.value.trim();
    const creatorVal = creator.value.trim();
    const licenseVal = license.value.trim();
    if (!urlVal || !/^https?:\/\//i.test(urlVal)) {
      setFieldError(errorBox, "Enter a valid http:// or https:// public source URL.");
      sourceUrl.focus();
      return;
    }
    if (!creatorVal) {
      setFieldError(errorBox, "Enter the creator or publisher name.");
      creator.focus();
      return;
    }
    if (!licenseVal) {
      setFieldError(errorBox, "Specify the license terms.");
      license.focus();
      return;
    }
    setFieldError(errorBox, "");
    addProjectAsset(
      project.id,
      {
        scene_number: Number(scene.value),
        asset_type: assetType.value,
        source_url: urlVal,
        creator: creatorVal,
        license_name: licenseVal,
        attribution: attribution.value.trim(),
        license_expires_at: expiry.value || null,
      },
      submit,
      errorBox
    );
  });

  return {
    form,
    refs: { scene, assetType, sourceUrl, saveDraft, updateTargetBanner },
  };
}

async function updateResearchVerification(briefId, status, button) {
  setBusy(button, true, "Updating…");
  try {
    await api(`/api/v1/research-briefs/${encodeURIComponent(briefId)}/verify`, {
      method: "PATCH",
      body: JSON.stringify({ fact_check_status: status }),
    });
    await refreshCurrentTopicPreserveState();
    showToast(`Research brief marked ${statusLabel(status)}.`);
  } catch (error) {
    showToast(error.message, true);
  } finally {
    setBusy(button, false);
  }
}

async function startProductionHandoff(scriptId, button) {
  setBusy(button, true, "Starting…");
  try {
    await api(`/api/v1/scripts/${encodeURIComponent(scriptId)}/production-project`, { method: "POST" });
    await refreshCurrentTopicPreserveState();
    showToast("Production handoff created for the approved script.");
  } catch (error) {
    showToast(error.message, true);
  } finally {
    setBusy(button, false);
  }
}

async function generateShotPlan(projectId, button) {
  setBusy(button, true, "Queueing…");
  try {
    const res = await runAiJob(
      "Generating scene-by-scene shot plan…",
      `/api/v1/video-projects/${encodeURIComponent(projectId)}/plan`
    );
    if (res && !res.job && res.production_project) {
      await refreshCurrentTopicPreserveState();
      showToast("Scene plan loaded.");
    }
  } catch (error) {
    showToast(error.message, true);
  } finally {
    setBusy(button, false);
  }
}

async function addProjectAsset(projectId, payload, button, errorBox) {
  setBusy(button, true, "Saving source…");
  try {
    await api(`/api/v1/video-projects/${encodeURIComponent(projectId)}/assets`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
    assetDrafts.delete(projectId);
    await refreshCurrentTopicPreserveState();
    showToast("Asset source recorded for license review.");
  } catch (error) {
    setFieldError(errorBox, error.message);
    showToast(error.message, true);
  } finally {
    setBusy(button, false);
  }
}

async function verifyAssetLicense(assetId, button) {
  setBusy(button, true, "Verifying…");
  try {
    const res = await api(`/api/v1/assets/${encodeURIComponent(assetId)}/verify-license`, { method: "POST" });
    await refreshCurrentTopicPreserveState();
    showToast(
      res.project_status === "ready_to_render"
        ? "License verified — all scenes are now verified and ready to render."
        : "License verification recorded."
    );
  } catch (error) {
    showToast(error.message, true);
  } finally {
    setBusy(button, false);
  }
}

async function rejectAssetLicense(assetId, button) {
  setBusy(button, true, "Rejecting…");
  try {
    await api(`/api/v1/assets/${encodeURIComponent(assetId)}/reject-license`, { method: "POST" });
    await refreshCurrentTopicPreserveState();
    showToast("Asset license marked as rejected.");
  } catch (error) {
    showToast(error.message, true);
  } finally {
    setBusy(button, false);
  }
}

async function reopenAssetLicense(assetId, button) {
  setBusy(button, true, "Reopening…");
  try {
    await api(`/api/v1/assets/${encodeURIComponent(assetId)}/reopen-license`, { method: "POST" });
    await refreshCurrentTopicPreserveState();
    showToast("Asset returned to Needs license check.");
  } catch (error) {
    showToast(error.message, true);
  } finally {
    setBusy(button, false);
  }
}

async function deleteProjectAsset(assetId, button) {
  setBusy(button, true, "Removing…");
  try {
    await api(`/api/v1/assets/${encodeURIComponent(assetId)}`, { method: "DELETE" });
    await refreshCurrentTopicPreserveState();
    showToast("Asset removed from production project.");
  } catch (error) {
    showToast(error.message, true);
  } finally {
    setBusy(button, false);
  }
}

async function reviseScript(scriptId, button) {
  setBusy(button, true, "Queueing…");
  try {
    await runAiJob(
      "Revising script from your feedback…",
      `/api/v1/scripts/${encodeURIComponent(scriptId)}/revise`,
      null,
      { topicId: selectedTopic }
    );
  } catch (error) {
    showToast(error.message, true);
  } finally {
    setBusy(button, false);
  }
}

async function updateTopicArchive(topicId, isArchived, button) {
  setBusy(button, true, isArchived ? "Restoring…" : "Archiving…");
  try {
    await api(`/api/v1/topics/${encodeURIComponent(topicId)}/${isArchived ? "restore" : "archive"}`, {
      method: "POST",
    });
    await loadTopics();
    if (topicList.querySelector(`[data-topic-id="${CSS.escape(topicId)}"]`)) {
      await refreshCurrentTopicPreserveState();
    }
    if (isArchived) {
      showToast("Idea restored to its previous stage.");
    } else {
      showToast("Idea archived.", false, {
        label: "Undo",
        onClick: async () => {
          try {
            await api(`/api/v1/topics/${encodeURIComponent(topicId)}/restore`, { method: "POST" });
            selectedTopic = topicId;
            await loadTopics();
            showToast("Idea restored.");
          } catch (err) {
            showToast(err.message, true);
          }
        },
      });
    }
  } catch (error) {
    showToast(error.message, true);
  } finally {
    setBusy(button, false);
  }
}

async function runBatchAction(action) {
  const visibleIds = new Set(allTopics.map((t) => t.id));
  const ids = Array.from(selectedBatchIds).filter((id) => visibleIds.has(id));
  if (!ids.length) return;
  const button = action === "archive" ? batchArchiveButton : batchRestoreButton;
  setBusy(button, true, action === "archive" ? "Archiving…" : "Restoring…");
  try {
    await Promise.all(ids.map((id) => api(`/api/v1/topics/${encodeURIComponent(id)}/${action}`, { method: "POST" })));
    selectedBatchIds.clear();
    batchMode = false;
    batchModeButton.setAttribute("aria-pressed", "false");
    batchBar.hidden = true;
    await loadTopics();
    showToast(`${ids.length} idea${ids.length > 1 ? "s" : ""} ${action === "archive" ? "archived" : "restored"}.`);
  } catch (error) {
    showToast(error.message, true);
  } finally {
    setBusy(button, false);
  }
}

async function runTopicAction(action, button) {
  if (!selectedTopic) return;
  const targetId = selectedTopic;
  const label = action === "research"
    ? "Running web-searched research brief…"
    : "Drafting review-ready script…";
  setBusy(button, true, "Queueing…");
  try {
    await runAiJob(label, `/api/v1/topics/${encodeURIComponent(targetId)}/${action}`, null, {
      topicId: targetId,
    });
  } catch (error) {
    showToast(error.message, true);
  } finally {
    setBusy(button, false);
  }
}

async function submitScriptReview(scriptId, decision, notes, button) {
  setBusy(button, true, "Saving…");
  try {
    const path = decision === "approve"
      ? `/api/v1/scripts/${encodeURIComponent(scriptId)}/approve`
      : `/api/v1/scripts/${encodeURIComponent(scriptId)}/request-changes`;
    const options = { method: "POST" };
    if (decision === "request-changes") options.body = JSON.stringify({ notes });
    await api(path, options);
    revisionDrafts.delete(scriptId);
    showToast(decision === "approve" ? "Script approved for production handoff." : "Change request recorded.");
    await Promise.all([refreshCurrentTopicPreserveState(), loadTopics()]);
  } catch (error) {
    showToast(error.message, true);
  } finally {
    setBusy(button, false);
  }
}

// Channel management dialog
function renderChannelDialogList() {
  channelListContainer.replaceChildren();
  for (const ch of channelsById.values()) {
    const card = element("div", "dialog-card");
    const info = element("div");
    info.append(
      element("strong", "", ch.name),
      element("p", "microcopy", `${(ch.language || "en").toUpperCase()} · ${ch.niche}`)
    );
    card.append(info);
    if (canEditContent()) {
      const editBtn = element("button", "button button-quiet", "Edit");
      editBtn.type = "button";
      editBtn.addEventListener("click", () => {
        channelEditId.value = ch.id;
        channelFormTitle.textContent = `Edit ${ch.name}`;
        channelNameInput.value = ch.name;
        channelLangInput.value = ch.language || "en";
        channelNicheInput.value = ch.niche || "";
        channelAudienceInput.value = ch.audience || "";
        channelStyleInput.value = ch.style_guide || "";
      });
      card.append(editBtn);
    }
    channelListContainer.append(card);
  }
}

function resetChannelForm() {
  channelEditId.value = "";
  channelFormTitle.textContent = "Create new channel";
  channelNameInput.value = "";
  channelLangInput.value = "en";
  channelNicheInput.value = "";
  channelAudienceInput.value = "";
  channelStyleInput.value = "";
  setFieldError(channelFormError, "");
}

// Ops & Admin dialog
async function loadOpsTab(tab) {
  for (const btn of opsDialog.querySelectorAll(".tab-btn")) {
    const active = btn.dataset.tab === tab;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", active ? "true" : "false");
  }
  opsDialogBody.replaceChildren(element("p", "microcopy", "Loading…"));

  try {
    if (tab === "jobs") {
      const [jobsRes, runsRes] = await Promise.all([
        api("/api/v1/jobs?limit=25"),
        api("/api/v1/agent-runs?limit=25"),
      ]);
      opsDialogBody.replaceChildren();
      opsDialogBody.append(element("h3", "", "Recent background jobs"));
      const tableWrap = element("div", "ops-table-wrap");
      const tbl = element("table", "ops-table");
      tbl.innerHTML = "<thead><tr><th>Type</th><th>Status</th><th>Attempts</th><th>Created by</th><th>Created</th><th>Action</th></tr></thead>";
      const tbody = element("tbody");
      for (const job of jobsRes.jobs || []) {
        const tr = element("tr");
        tr.append(
          element("td", "mono-code", job.job_type),
          element("td", "", statusLabel(job.status)),
          element("td", "mono-code", `${job.attempts}/${job.max_attempts}`),
          element("td", "", job.created_by),
          element("td", "mono-code", new Date(job.created_at).toLocaleString())
        );
        const actionTd = element("td");
        if (job.status === "queued" || job.status === "running") {
          const cancelBtn = element("button", "button button-warn", "Cancel");
          cancelBtn.type = "button";
          cancelBtn.addEventListener("click", async () => {
            await api(`/api/v1/jobs/${encodeURIComponent(job.id)}/cancel`, { method: "POST" });
            loadOpsTab("jobs");
          });
          actionTd.append(cancelBtn);
        } else {
          actionTd.textContent = job.error_message ? job.error_message.slice(0, 60) : "—";
        }
        tr.append(actionTd);
        tbody.append(tr);
      }
      tbl.append(tbody);
      tableWrap.append(tbl);
      opsDialogBody.append(tableWrap);

      opsDialogBody.append(element("h3", "", "Recent AI agent runs"));
      const runWrap = element("div", "ops-table-wrap");
      const runTbl = element("table", "ops-table");
      runTbl.innerHTML = "<thead><tr><th>Agent</th><th>Provider</th><th>Model</th><th>Status</th><th>Tokens</th><th>Duration</th><th>Started</th></tr></thead>";
      const rBody = element("tbody");
      for (const run of runsRes.agent_runs || []) {
        const tr = element("tr");
        tr.append(
          element("td", "", run.agent_name),
          element("td", "mono-code", run.provider_name || "openai"),
          element("td", "mono-code", run.model_name || "—"),
          element("td", "", statusLabel(run.status)),
          element("td", "mono-code", run.total_tokens ? String(run.total_tokens) : "—"),
          element("td", "mono-code", run.duration_ms ? `${run.duration_ms}ms` : "—"),
          element("td", "mono-code", new Date(run.started_at).toLocaleString())
        );
        rBody.append(tr);
      }
      runTbl.append(rBody);
      runWrap.append(runTbl);
      opsDialogBody.append(runWrap);
    } else if (tab === "audit") {
      const res = await api("/api/v1/audit-logs?limit=50");
      opsDialogBody.replaceChildren(element("h3", "", "Audit log"));
      const wrap = element("div", "ops-table-wrap");
      const tbl = element("table", "ops-table");
      tbl.innerHTML = "<thead><tr><th>Time</th><th>Actor</th><th>Action</th><th>Entity</th><th>IP</th></tr></thead>";
      const tbody = element("tbody");
      for (const log of res.audit_logs || []) {
        const tr = element("tr");
        tr.append(
          element("td", "mono-code", new Date(log.created_at).toLocaleString()),
          element("td", "", log.actor_label),
          element("td", "mono-code", log.action),
          element("td", "mono-code", log.entity_type ? `${log.entity_type}:${(log.entity_id || "").slice(0, 8)}` : "—"),
          element("td", "mono-code", log.ip_address || "—")
        );
        tbody.append(tr);
      }
      tbl.append(tbody);
      wrap.append(tbl);
      opsDialogBody.append(wrap);
    } else if (tab === "users") {
      const res = await api("/api/v1/admin/users");
      opsDialogBody.replaceChildren(element("h3", "", "Team accounts"));
      const list = element("div", "dialog-list");
      for (const u of res.users || []) {
        const card = element("div", "dialog-card");
        const info = element("div");
        info.append(
          element("strong", "", `${u.email} (${u.role})`),
          element("p", "microcopy", `${u.full_name || "No name"} · ${u.is_active ? "Active" : "Disabled"}`)
        );
        card.append(info);
        if (u.id !== currentPrincipal.actor_id) {
          const toggleBtn = element("button", "button button-outline", u.is_active ? "Disable" : "Enable");
          toggleBtn.type = "button";
          toggleBtn.addEventListener("click", async () => {
            await api(`/api/v1/admin/users/${encodeURIComponent(u.id)}`, {
              method: "PATCH",
              body: JSON.stringify({ is_active: !u.is_active }),
            });
            loadOpsTab("users");
          });
          card.append(toggleBtn);
        }
        list.append(card);
      }
      opsDialogBody.append(list);

      const form = element("form", "dialog-form");
      form.append(element("h3", "", "Add team member"));
      const emailIn = element("input");
      emailIn.type = "email";
      emailIn.required = true;
      emailIn.placeholder = "editor@studio.com";
      const nameIn = element("input");
      nameIn.placeholder = "Full name";
      const passIn = element("input");
      passIn.type = "password";
      passIn.required = true;
      passIn.minLength = 10;
      passIn.placeholder = "Minimum 10 characters";
      const roleSel = element("select");
      for (const r of ["editor", "reviewer", "admin"]) {
        const opt = element("option", "", r);
        opt.value = r;
        roleSel.append(opt);
      }
      const errBox = element("p", "field-error");
      errBox.hidden = true;
      const createBtn = element("button", "button button-accent inline-action-gap", "Create user");
      createBtn.type = "submit";
      form.append(
        element("label", "", "Email"), emailIn,
        element("label", "", "Full name"), nameIn,
        element("label", "", "Temporary password"), passIn,
        element("label", "", "Role"), roleSel,
        errBox,
        createBtn
      );
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        setFieldError(errBox, "");
        try {
          await api("/api/v1/admin/users", {
            method: "POST",
            body: JSON.stringify({
              email: emailIn.value.trim(),
              full_name: nameIn.value.trim(),
              password: passIn.value,
              role: roleSel.value,
            }),
          });
          showToast("Team user created.");
          loadOpsTab("users");
        } catch (err) {
          setFieldError(errBox, err.message);
        }
      });
      opsDialogBody.append(form);
    } else if (tab === "keys") {
      const res = await api("/api/v1/admin/api-keys");
      opsDialogBody.replaceChildren(element("h3", "", "Automation API keys (n8n)"));
      const list = element("div", "dialog-list");
      for (const k of res.api_keys || []) {
        const card = element("div", "dialog-card");
        const info = element("div");
        info.append(
          element("strong", "", `${k.name} (${k.role})`),
          element("p", "microcopy", `Prefix: ${k.key_prefix} · ${k.revoked_at ? "Revoked" : "Active"}`)
        );
        card.append(info);
        if (!k.revoked_at) {
          const revBtn = element("button", "button button-danger", "Revoke");
          revBtn.type = "button";
          revBtn.addEventListener("click", async () => {
            await api(`/api/v1/admin/api-keys/${encodeURIComponent(k.id)}`, { method: "DELETE" });
            showToast("API key revoked.");
            loadOpsTab("keys");
          });
          card.append(revBtn);
        }
        list.append(card);
      }
      opsDialogBody.append(list);

      const revealSlot = element("div");
      opsDialogBody.append(revealSlot);

      const form = element("form", "dialog-form");
      form.append(element("h3", "", "Generate new API key"));
      const nameIn = element("input");
      nameIn.required = true;
      nameIn.placeholder = "e.g. n8n-production";
      const roleSel = element("select");
      for (const r of ["editor", "reviewer", "admin"]) {
        const opt = element("option", "", r);
        opt.value = r;
        roleSel.append(opt);
      }
      const createBtn = element("button", "button button-accent inline-action-gap", "Create API key");
      createBtn.type = "submit";
      form.append(element("label", "", "Key name"), nameIn, element("label", "", "Role"), roleSel, createBtn);
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        try {
          const created = await api("/api/v1/admin/api-keys", {
            method: "POST",
            body: JSON.stringify({ name: nameIn.value.trim(), role: roleSel.value }),
          });
          revealSlot.replaceChildren();
          const box = element("div", "key-reveal-box");
          box.append(element("strong", "", "Copy this API key now — it will not be shown again:"));
          const row = element("div", "key-reveal-row");
          const codeEl = element("code", "", created.raw_key);
          const copyBtn = element("button", "button button-quiet", "Copy key");
          copyBtn.type = "button";
          copyBtn.addEventListener("click", async () => {
            await navigator.clipboard.writeText(created.raw_key);
            showToast("API key copied.");
          });
          row.append(codeEl, copyBtn);
          box.append(row);
          revealSlot.append(box);
          nameIn.value = "";
        } catch (err) {
          showToast(err.message, true);
        }
      });
      opsDialogBody.append(form);
    }
  } catch (err) {
    opsDialogBody.replaceChildren(element("p", "field-error", err.message));
  }
}

// Event bindings
loginForm.addEventListener("submit", signIn);
disconnectButton.addEventListener("click", async () => {
  try {
    await api("/api/v1/auth/logout", { method: "POST", skipAutoDisconnect: true });
  } catch {
    // Ignore logout transport failure
  }
  signOutLocal("Signed out.");
});

togglePasswordButton.addEventListener("click", () => {
  const show = loginPasswordInput.type === "password";
  loginPasswordInput.type = show ? "text" : "password";
  togglePasswordButton.setAttribute("aria-pressed", show ? "true" : "false");
  togglePasswordButton.setAttribute("aria-label", show ? "Hide password" : "Show password");
  togglePasswordButton.title = show ? "Hide password" : "Show password";
});

nicheInput.addEventListener("input", () => { dirtyNiche = true; });
audienceInput.addEventListener("input", () => { dirtyAudience = true; });

channelSelect.addEventListener("change", async () => {
  selectedChannel = channelSelect.value;
  selectedTopic = "";
  currentTopicData = null;
  currentOffset = 0;
  selectedBatchIds.clear();
  batchMode = false;
  batchModeButton.setAttribute("aria-pressed", "false");
  batchBar.hidden = true;
  clearDetailPanel();
  updateStepper(null);
  applyChannelContext(channelsById.get(selectedChannel), false);
  try {
    await loadTopics();
  } catch (error) {
    showToast(error.message, true);
  }
});

refreshTopicsButton.addEventListener("click", async () => {
  setBusy(refreshTopicsButton, true, "Refreshing…");
  try {
    await loadTopics();
    showToast("Idea board refreshed.");
  } catch (error) {
    showToast(error.message, true);
  } finally {
    setBusy(refreshTopicsButton, false);
  }
});

topicView.addEventListener("change", async () => {
  selectedTopic = "";
  currentTopicData = null;
  currentOffset = 0;
  selectedBatchIds.clear();
  batchMode = false;
  batchModeButton.setAttribute("aria-pressed", "false");
  batchBar.hidden = true;
  if (topicView.value === "archived") {
    stageFilter.value = "all";
    stageFilter.disabled = true;
  } else {
    stageFilter.disabled = !currentPrincipal;
  }
  clearDetailPanel();
  updateStepper(null);
  try {
    await loadTopics();
  } catch (error) {
    showToast(error.message, true);
  }
});

topicSearch.addEventListener("input", () => {
  clearTimeout(searchDebounceTimer);
  searchDebounceTimer = setTimeout(() => {
    currentOffset = 0;
    loadTopics().catch((e) => showToast(e.message, true));
  }, 250);
});
stageFilter.addEventListener("change", () => {
  currentOffset = 0;
  loadTopics().catch((e) => showToast(e.message, true));
});
topicSort.addEventListener("change", () => {
  currentOffset = 0;
  loadTopics().catch((e) => showToast(e.message, true));
});

prevPageButton.addEventListener("click", () => {
  currentOffset = Math.max(0, currentOffset - PAGE_LIMIT);
  loadTopics().catch((e) => showToast(e.message, true));
});
nextPageButton.addEventListener("click", () => {
  currentOffset += PAGE_LIMIT;
  loadTopics().catch((e) => showToast(e.message, true));
});

batchModeButton.addEventListener("click", () => {
  batchMode = !batchMode;
  selectedBatchIds.clear();
  batchModeButton.setAttribute("aria-pressed", batchMode ? "true" : "false");
  renderTopicsBoard();
});

batchSelectAllButton.addEventListener("click", () => {
  if (selectedBatchIds.size === allTopics.length) selectedBatchIds.clear();
  else for (const topic of allTopics) selectedBatchIds.add(topic.id);
  renderTopicsBoard();
});

batchCancelButton.addEventListener("click", () => {
  batchMode = false;
  selectedBatchIds.clear();
  batchModeButton.setAttribute("aria-pressed", "false");
  renderTopicsBoard();
});

batchArchiveButton.addEventListener("click", () => runBatchAction("archive"));
batchRestoreButton.addEventListener("click", () => runBatchAction("restore"));

cancelAiButton.addEventListener("click", async () => {
  if (!activeJobId) return;
  cancelAiButton.disabled = true;
  try {
    await api(`/api/v1/jobs/${encodeURIComponent(activeJobId)}/cancel`, { method: "POST" });
    showToast("Cancellation requested.");
  } catch (err) {
    showToast(err.message, true);
    cancelAiButton.disabled = false;
  }
});

openChannelsButton.addEventListener("click", () => {
  resetChannelForm();
  renderChannelDialogList();
  channelForm.hidden = !canEditContent();
  channelDialog.showModal();
});
closeChannelDialog.addEventListener("click", () => channelDialog.close());
resetChannelFormBtn.addEventListener("click", resetChannelForm);
channelForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  setFieldError(channelFormError, "");
  const payload = {
    name: channelNameInput.value.trim(),
    language: channelLangInput.value.trim(),
    niche: channelNicheInput.value.trim(),
    audience: channelAudienceInput.value.trim(),
    style_guide: channelStyleInput.value.trim(),
  };
  setBusy(saveChannelBtn, true, "Saving…");
  try {
    const editingId = channelEditId.value;
    const res = editingId
      ? await api(`/api/v1/channels/${encodeURIComponent(editingId)}`, {
          method: "PATCH",
          body: JSON.stringify(payload),
        })
      : await api("/api/v1/channels", {
          method: "POST",
          body: JSON.stringify(payload),
        });
    selectedChannel = res.channel.id;
    await hydrateWorkspace();
    renderChannelDialogList();
    resetChannelForm();
    showToast(editingId ? "Channel updated." : "Channel created.");
  } catch (err) {
    setFieldError(channelFormError, err.message);
  } finally {
    setBusy(saveChannelBtn, false);
  }
});

openOpsButton.addEventListener("click", () => {
  opsDialog.showModal();
  loadOpsTab("jobs");
});
closeOpsDialog.addEventListener("click", () => opsDialog.close());
for (const btn of opsDialog.querySelectorAll(".tab-btn")) {
  btn.addEventListener("click", () => loadOpsTab(btn.dataset.tab));
}

let discoveredProviderModels = [];
let providerModelActiveIndex = -1;

function getProviderModelOptions() {
  const pType = providerTypeSelect.value;
  const meta = aiProviderCatalog[pType] || {};
  const suggested = meta.suggested_models || [];
  const merged = [];
  const seen = new Set();
  for (const m of [...discoveredProviderModels, ...suggested]) {
    const val = String(m || "").trim();
    if (!val || seen.has(val)) continue;
    seen.add(val);
    merged.push(val);
  }
  return merged;
}

function closeProviderModelMenu() {
  providerModelMenu.hidden = true;
  providerModelActiveIndex = -1;
  providerModelInput.setAttribute("aria-expanded", "false");
  providerModelToggleBtn.setAttribute("aria-expanded", "false");
}

function selectProviderModel(modelName) {
  providerModelInput.value = modelName;
  closeProviderModelMenu();
  providerModelInput.focus();
}

function renderProviderModelMenu(filterQuery = "") {
  const allOptions = getProviderModelOptions();
  const query = filterQuery.trim().toLowerCase();
  const matches = query
    ? allOptions.filter((m) => m.toLowerCase().includes(query))
    : allOptions;
  const currentVal = providerModelInput.value.trim();

  providerModelMenu.replaceChildren();
  providerModelActiveIndex = -1;

  if (!matches.length) {
    if (query) {
      const customBtn = element("button", "model-option");
      customBtn.type = "button";
      customBtn.setAttribute("role", "option");
      customBtn.dataset.value = filterQuery.trim();
      customBtn.append(
        element("span", "", filterQuery.trim()),
        element("span", "model-option-badge", "Custom")
      );
      customBtn.addEventListener("mousedown", (e) => {
        e.preventDefault();
        selectProviderModel(filterQuery.trim());
      });
      providerModelMenu.append(customBtn);
    } else {
      providerModelMenu.append(
        element("div", "model-menu-empty", "Type a model name or click refresh to load models.")
      );
    }
    return;
  }

  matches.forEach((modelName, idx) => {
    const btn = element(
      "button",
      modelName === currentVal ? "model-option is-selected" : "model-option"
    );
    btn.type = "button";
    btn.setAttribute("role", "option");
    btn.setAttribute("aria-selected", modelName === currentVal ? "true" : "false");
    btn.dataset.value = modelName;
    btn.dataset.index = String(idx);
    btn.append(element("span", "", modelName));
    if (modelName === currentVal) {
      btn.append(element("span", "model-option-badge", "Selected"));
    }
    btn.addEventListener("mousedown", (e) => {
      e.preventDefault();
      selectProviderModel(modelName);
    });
    providerModelMenu.append(btn);
  });
}

function openProviderModelMenu(filterQuery = "") {
  renderProviderModelMenu(filterQuery);
  providerModelMenu.hidden = false;
  providerModelInput.setAttribute("aria-expanded", "true");
  providerModelToggleBtn.setAttribute("aria-expanded", "true");
}

function highlightProviderModelOption(nextIndex) {
  const options = Array.from(providerModelMenu.querySelectorAll(".model-option"));
  if (!options.length) return;
  const bounded = ((nextIndex % options.length) + options.length) % options.length;
  providerModelActiveIndex = bounded;
  options.forEach((opt, i) => {
    opt.classList.toggle("is-active", i === bounded);
  });
  options[bounded].scrollIntoView({ block: "nearest" });
}

async function fetchProviderModelsLive() {
  setFieldError(providerFormError, "");
  providerModelFetchBtn.disabled = true;
  providerModelFetchBtn.classList.add("is-loading");
  try {
    const res = await api("/api/v1/ai-providers/models", {
      method: "POST",
      body: JSON.stringify({
        provider: providerTypeSelect.value,
        base_url: providerBaseUrlInput.value.trim(),
        api_key: providerApiKeyInput.value.trim(),
        provider_id: providerEditId.value || null,
      }),
    });
    const live = Array.isArray(res.models) ? res.models : [];
    discoveredProviderModels = live;
    if (live.length) {
      openProviderModelMenu("");
      showToast(`Loaded ${live.length} model${live.length === 1 ? "" : "s"}.`);
    } else {
      openProviderModelMenu("");
      showToast("No models returned by endpoint; showing defaults.");
    }
  } catch (err) {
    setFieldError(providerFormError, err.message);
  } finally {
    providerModelFetchBtn.disabled = false;
    providerModelFetchBtn.classList.remove("is-loading");
  }
}

function syncProviderFormDefaults(preserveUserInputs = false) {
  const pType = providerTypeSelect.value;
  const meta = aiProviderCatalog[pType] || {};
  const isEditing = Boolean(providerEditId.value);
  const needsKey = Boolean(meta.requires_api_key);

  providerKeyRequiredMark.hidden = !needsKey || isEditing;
  providerApiKeyInput.required = needsKey && !isEditing;
  providerApiKeyInput.placeholder = pType === "ollama"
    ? "Optional (leave blank for local Ollama)"
    : isEditing
      ? "Leave blank to keep existing key"
      : "Paste your provider API key";

  const suggested = meta.suggested_models || [];
  if (!preserveUserInputs) {
    discoveredProviderModels = [];
    if (!providerModelInput.value.trim() && suggested.length) {
      providerModelInput.value = suggested[0];
    }
    if (meta.default_base_url !== undefined) {
      providerBaseUrlInput.value = meta.default_base_url || "";
    }
  }
  if (!providerModelMenu.hidden) {
    renderProviderModelMenu("");
  }
}

function resetProviderForm() {
  providerEditId.value = "";
  providerFormTitle.textContent = "Add AI provider";
  providerTypeSelect.disabled = false;
  providerTypeSelect.value = "openai";
  providerDisplayName.value = "";
  providerModelInput.value = "";
  providerBaseUrlInput.value = "";
  providerApiKeyInput.value = "";
  providerDefaultCheck.checked = true;
  discoveredProviderModels = [];
  closeProviderModelMenu();
  setFieldError(providerFormError, "");
  syncProviderFormDefaults(false);
}

function renderProvidersDialogList() {
  providersListContainer.replaceChildren();
  if (!aiProviders.length) {
    providersListContainer.append(
      element("p", "microcopy", "No custom AI providers saved yet. Add OpenAI, Gemini, Claude, Ollama, or OpenAI-compatible credentials below.")
    );
    return;
  }
  for (const p of aiProviders) {
    const card = element("div", "dialog-card");
    const info = element("div");
    info.append(element("strong", "", p.display_name));
    const meta = element("div", "provider-card-meta");
    meta.append(
      element("span", "status-chip", p.provider),
      element("span", "mono-code", p.model_name),
      element("span", "microcopy", p.key_hint || "Configured")
    );
    if (p.is_default) {
      meta.append(element("span", "status-chip status-approved", "Default"));
    }
    info.append(meta);
    card.append(info);

    const actions = element("div", "provider-card-actions");
    const testBtn = element("button", "button button-quiet", "Test");
    testBtn.type = "button";
    testBtn.addEventListener("click", async () => {
      setBusy(testBtn, true, "Testing…");
      try {
        const res = await api(`/api/v1/ai-providers/${encodeURIComponent(p.id)}/test`, { method: "POST" });
        showToast(`${p.display_name} connected (${res.result.latency_ms}ms).`);
      } catch (err) {
        showToast(err.message, true);
      } finally {
        setBusy(testBtn, false);
      }
    });
    actions.append(testBtn);

    if (!p.is_default) {
      const defBtn = element("button", "button button-outline", "Set default");
      defBtn.type = "button";
      defBtn.addEventListener("click", async () => {
        try {
          await api(`/api/v1/ai-providers/${encodeURIComponent(p.id)}`, {
            method: "PATCH",
            body: JSON.stringify({ is_default: true }),
          });
          selectedProviderId = p.id;
          await loadAiProviders();
          renderProvidersDialogList();
          showToast(`${p.display_name} set as default.`);
        } catch (err) {
          showToast(err.message, true);
        }
      });
      actions.append(defBtn);
    }

    const editBtn = element("button", "button button-quiet", "Edit");
    editBtn.type = "button";
    editBtn.addEventListener("click", () => {
      providerEditId.value = p.id;
      providerFormTitle.textContent = `Edit ${p.display_name}`;
      providerTypeSelect.value = p.provider;
      providerTypeSelect.disabled = true;
      providerDisplayName.value = p.display_name;
      providerModelInput.value = p.model_name;
      providerBaseUrlInput.value = p.base_url || "";
      providerApiKeyInput.value = "";
      providerDefaultCheck.checked = Boolean(p.is_default);
      discoveredProviderModels = [];
      closeProviderModelMenu();
      setFieldError(providerFormError, "");
      syncProviderFormDefaults(true);
    });
    actions.append(editBtn);

    const delBtn = element("button", "button button-danger", "Delete");
    delBtn.type = "button";
    delBtn.addEventListener("click", async () => {
      try {
        await api(`/api/v1/ai-providers/${encodeURIComponent(p.id)}`, { method: "DELETE" });
        if (selectedProviderId === p.id) selectedProviderId = "";
        await loadAiProviders();
        renderProvidersDialogList();
        showToast(`${p.display_name} removed.`);
      } catch (err) {
        showToast(err.message, true);
      }
    });
    actions.append(delBtn);

    card.append(actions);
    providersListContainer.append(card);
  }
}

function openProvidersModal() {
  resetProviderForm();
  renderProvidersDialogList();
  providersDialog.showModal();
}

openProvidersButton.addEventListener("click", openProvidersModal);
manageProvidersButton.addEventListener("click", openProvidersModal);
closeProvidersDialog.addEventListener("click", () => {
  closeProviderModelMenu();
  providersDialog.close();
});
resetProviderFormBtn.addEventListener("click", resetProviderForm);
providerTypeSelect.addEventListener("change", () => {
  providerModelInput.value = "";
  discoveredProviderModels = [];
  closeProviderModelMenu();
  syncProviderFormDefaults(false);
});
providerModelToggleBtn.addEventListener("click", () => {
  if (providerModelMenu.hidden) {
    openProviderModelMenu("");
    providerModelInput.focus();
  } else {
    closeProviderModelMenu();
  }
});
providerModelFetchBtn.addEventListener("click", () => {
  fetchProviderModelsLive();
});
providerModelInput.addEventListener("click", () => {
  if (providerModelMenu.hidden) {
    openProviderModelMenu("");
  }
});
providerModelInput.addEventListener("input", () => {
  openProviderModelMenu(providerModelInput.value);
});
providerModelInput.addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown") {
    e.preventDefault();
    if (providerModelMenu.hidden) {
      openProviderModelMenu("");
    }
    highlightProviderModelOption(providerModelActiveIndex + 1);
  } else if (e.key === "ArrowUp") {
    e.preventDefault();
    if (providerModelMenu.hidden) {
      openProviderModelMenu("");
    }
    highlightProviderModelOption(providerModelActiveIndex - 1);
  } else if (e.key === "Enter" && !providerModelMenu.hidden && providerModelActiveIndex >= 0) {
    e.preventDefault();
    const options = providerModelMenu.querySelectorAll(".model-option");
    const chosen = options[providerModelActiveIndex];
    if (chosen?.dataset.value) {
      selectProviderModel(chosen.dataset.value);
    }
  } else if (e.key === "Escape" && !providerModelMenu.hidden) {
    e.preventDefault();
    e.stopPropagation();
    closeProviderModelMenu();
  }
});
document.addEventListener("click", (e) => {
  if (!providerModelMenu.hidden && !providerModelCombobox.contains(e.target)) {
    closeProviderModelMenu();
  }
});
toggleProviderKeyBtn.addEventListener("click", () => {
  const show = providerApiKeyInput.type === "password";
  providerApiKeyInput.type = show ? "text" : "password";
  toggleProviderKeyBtn.setAttribute("aria-pressed", show ? "true" : "false");
  toggleProviderKeyBtn.setAttribute("aria-label", show ? "Hide API key" : "Show API key");
});
aiProviderSelect.addEventListener("change", () => {
  selectedProviderId = aiProviderSelect.value;
  const active = aiProviders.find((p) => p.id === selectedProviderId);
  if (active) {
    aiProviderHint.textContent = `Using ${active.provider} · ${active.model_name} (${active.key_hint || "configured"})`;
  }
});

providerForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  setFieldError(providerFormError, "");
  const editingId = providerEditId.value;
  const payload = {
    display_name: providerDisplayName.value.trim(),
    model_name: providerModelInput.value.trim(),
    base_url: providerBaseUrlInput.value.trim(),
    is_default: providerDefaultCheck.checked,
  };
  const keyVal = providerApiKeyInput.value.trim();
  if (!editingId) {
    payload.provider = providerTypeSelect.value;
    payload.api_key = keyVal;
  } else if (keyVal) {
    payload.api_key = keyVal;
  }

  setBusy(saveProviderBtn, true, "Saving…");
  try {
    const res = editingId
      ? await api(`/api/v1/ai-providers/${encodeURIComponent(editingId)}`, {
          method: "PATCH",
          body: JSON.stringify(payload),
        })
      : await api("/api/v1/ai-providers", {
          method: "POST",
          body: JSON.stringify(payload),
        });
    selectedProviderId = res.provider.id;
    await loadAiProviders();
    renderProvidersDialogList();
    resetProviderForm();
    showToast(editingId ? "AI provider updated." : "AI provider saved.");
  } catch (err) {
    setFieldError(providerFormError, err.message);
  } finally {
    setBusy(saveProviderBtn, false);
  }
});

toastAction.addEventListener("click", () => {
  const fn = toastActionHandler;
  hideToast();
  if (fn) fn();
});
toastClose.addEventListener("click", hideToast);

topicForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  setFieldError(topicFormError, "");
  if (!currentPrincipal) return showToast("Sign in first.", true);
  if (!selectedChannel) return showToast("Select a channel first.", true);

  const niche = nicheInput.value.trim();
  const audience = audienceInput.value.trim();
  const count = Number(countSelect.value);
  if (niche.length < 3) {
    setFieldError(topicFormError, "Channel niche must be at least 3 characters.");
    nicheInput.focus();
    return;
  }

  setBusy(generateButton, true, "Queueing…");
  try {
    await runAiJob(`Generating ${count} topic ideas…`, "/api/v1/topics/generate", {
      channel_id: selectedChannel,
      niche,
      audience,
      count,
    });
  } catch (error) {
    setFieldError(topicFormError, error.message);
    showToast(error.message, true);
  } finally {
    setBusy(generateButton, false);
  }
});

// Boot: check existing cookie session
(async () => {
  updateStepper(null);
  try {
    await hydrateWorkspace();
  } catch {
    signOutLocal("");
  }
})();
