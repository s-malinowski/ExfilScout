import { invoke } from "@tauri-apps/api/core";
export const openUrl = (url: string) => void invoke("open_url", { url });
