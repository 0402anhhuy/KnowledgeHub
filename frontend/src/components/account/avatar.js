const AVATAR_GRADIENTS = [
    ["#0ea5e9", "#2563eb"],
    ["#8b5cf6", "#ec4899"],
    ["#10b981", "#0d9488"],
    ["#f59e0b", "#ef4444"],
    ["#6366f1", "#0ea5e9"],
    ["#ec4899", "#f43f5e"],
];

const hashSeed = (value) => {
    let hash = 0;
    for (let index = 0; index < value.length; index += 1) {
        hash = (hash * 31 + value.charCodeAt(index)) >>> 0;
    }
    return hash;
};

/** Chữ cái đầu cho avatar: "Trần Anh Huy" -> "TH", một từ -> chữ đầu, rỗng -> từ email. */
export const getInitials = (name = "", email = "") => {
    const words = String(name).trim().split(/\s+/).filter(Boolean);
    if (words.length >= 2) {
        return `${words[0][0]}${words[words.length - 1][0]}`.toUpperCase();
    }
    if (words.length === 1) {
        return words[0][0].toUpperCase();
    }
    const local = String(email).split("@")[0] || "";
    return local ? local.slice(0, 2).toUpperCase() : "U";
};

/** Gradient ổn định theo tên/email để mỗi tài khoản luôn cùng một màu avatar. */
export const getAvatarStyle = (seed = "") => {
    const key = String(seed || "").toLowerCase();
    const [from, to] = AVATAR_GRADIENTS[hashSeed(key) % AVATAR_GRADIENTS.length];
    return { background: `linear-gradient(135deg, ${from}, ${to})` };
};
