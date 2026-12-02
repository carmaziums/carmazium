/** Only read provider error fields; never return access/refresh tokens. */
export function getAuthCallbackError(search: string, hash: string): { code: string; message: string } | null {
    for (const input of [search.replace(/^\?/, ""), hash.replace(/^#/, "")]) {
        const params = new URLSearchParams(input)
        if (params.has("error") || params.has("error_code")) {
            return {
                code: params.get("error_code") || params.get("error") || "",
                message: params.get("error_description") || "",
            }
        }
    }
    return null
}
