import { createSupabaseStore } from "../_shared/supabase-store.ts";
import { createHandler } from "./handler.ts";

const store = createSupabaseStore({
  url: Deno.env.get("SUPABASE_URL") ?? "",
  publishableKey: Deno.env.get("GAME_BACKEND_PUBLIC_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY") ?? Deno.env.get("SUPABASE_ANON_KEY") ?? "",
  secretKey: Deno.env.get("GAME_BACKEND_SECRET_KEY") ?? Deno.env.get("SUPABASE_SECRET_KEY") ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
});

Deno.serve(createHandler({
  store,
  allowedOrigins: (Deno.env.get("ALLOWED_ORIGINS") ?? "").split(",").map((origin) => origin.trim()).filter(Boolean),
  logError: (error) => console.error(JSON.stringify(error)), // Handler supplies only request IDs and error codes.
}));
