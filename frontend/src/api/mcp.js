import { request } from "@/api/client.js";

/** Quản lý Personal Access Token cho MCP server. */
export const mcpApi = {
    listTokens: () => request("/mcp/tokens"),

    createToken: ({ name, scopes }) =>
        request("/mcp/tokens", {
            method: "POST",
            body: JSON.stringify({ name, scopes }),
        }),

    revokeToken: (tokenId) =>
        request(`/mcp/tokens/${tokenId}`, {
            method: "DELETE",
        }),
};
