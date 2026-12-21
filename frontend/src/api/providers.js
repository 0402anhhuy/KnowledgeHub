import { request } from "@/api/client.js";

export const providerApi = {
    catalog: () => request("/providers/catalog"),
    availableModels: () => request("/providers/models"),
};
