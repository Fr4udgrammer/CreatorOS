export function csrfHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
    };

    const match = document.cookie.match(/(?:^|;\s*)XSRF-TOKEN=([^;]+)/);
    if (match?.[1]) {
        headers['X-XSRF-TOKEN'] = decodeURIComponent(match[1]);
        return headers;
    }

    const meta = document.querySelector<HTMLMetaElement>('meta[name="csrf-token"]')?.content;
    if (meta) {
        headers['X-CSRF-TOKEN'] = meta;
    }
    return headers;
}
