import { request } from "@/api/client.js";

export const usersApi = {
    update: (userId, changes) =>
        request(`/users/${userId}`, {
            method: "PATCH",
            body: JSON.stringify(changes),
        }),
};
