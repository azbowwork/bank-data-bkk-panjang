import { handlers } from "@/auth";

// Mengekspor GET dan POST handler bawaan Auth.js untuk menangani alur OAuth Google,
// callback, session check, dan sign out.
export const { GET, POST } = handlers;