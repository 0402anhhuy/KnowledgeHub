import { request } from "@/api/client.js";

export const skillApi = {
    listSkills: () => request("/skills"),
};
