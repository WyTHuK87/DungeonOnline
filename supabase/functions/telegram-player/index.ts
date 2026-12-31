import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const encoder = new TextEncoder();

function hex(buffer: ArrayBuffer) {
  return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function hmac(keyBytes: Uint8Array, message: string) {
  const key = await crypto.subtle.importKey(
    "raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(message)));
}

function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function verifyTelegramInitData(initData: string, botToken: string) {
  const params = new URLSearchParams(initData);
  const receivedHash = params.get("hash");
  if (!receivedHash) throw new Error("Missing Telegram signature");
  params.delete("hash");

  const pairs = [...params.entries()].sort(([a], [b]) => a.localeCompare(b));
  const dataCheckString = pairs.map(([key, value]) => `${key}=${value}`).join("\n");

  // Telegram Mini Apps validation: secret = HMAC("WebAppData", bot_token).
  const secret = await hmac(encoder.encode("WebAppData"), botToken);
  const calculatedHash = hex(await crypto.subtle.sign(
    "HMAC",
    await crypto.subtle.importKey("raw", secret, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]),
    encoder.encode(dataCheckString),
  ));
  if (!safeEqual(calculatedHash, receivedHash.toLowerCase())) {
    throw new Error("Invalid Telegram signature");
  }

  const authDate = Number(params.get("auth_date"));
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(authDate) || authDate > now + 300 || now - authDate > 86400) {
    throw new Error("Telegram session expired. Reopen the Mini App.");
  }
  const userJson = params.get("user");
  if (!userJson) throw new Error("Telegram user is missing");
  const user = JSON.parse(userJson);
  if (!Number.isSafeInteger(user.id) || user.id <= 0) throw new Error("Invalid Telegram user");
  return user as { id: number; username?: string; first_name?: string; last_name?: string };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  try {
    const { initData, action, character, movement, attack, cityAction: bodyCityAction, activity: bodyActivity } = await req.json();
    if (typeof initData !== "string" || initData.length > 8192) {
      return new Response(JSON.stringify({ error: "Invalid initData" }), {
        status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const botToken = Deno.env.get("TELEGRAM_BOT_TOKEN");
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!botToken || !supabaseUrl || !serviceRoleKey) {
      throw new Error("Telegram backend secrets are not configured");
    }

    const user = await verifyTelegramInitData(initData, botToken);
    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const displayName = user.username ? "@" + user.username : (user.first_name || "Житель");

    const identity = {
      telegram_id: user.id,
      username: user.username ?? null,
      first_name: user.first_name ?? null,
      last_name: user.last_name ?? null,
    };

    if (action === "presence") {
      const allowedActivities = new Set([
        "Осматривает город", "Собирает древесину", "Добывает камень",
        "Изучает знания", "Строит дом", "Строит библиотеку",
        "Строит мастерскую", "Выполняет поручение",
      ]);
      const activity = typeof bodyActivity === "string" && allowedActivities.has(bodyActivity)
        ? bodyActivity
        : "Осматривает город";
      const { error: presenceError } = await admin.from("city_presence").upsert({
        telegram_id: user.id,
        display_name,
        activity,
        last_seen: new Date().toISOString(),
      }, { onConflict: "telegram_id" });
      if (presenceError) throw presenceError;
      const { data: online, error: onlineError } = await admin.from("city_presence")
        .select("display_name,activity,last_seen")
        .gt("last_seen", new Date(Date.now() - 60000).toISOString())
        .order("last_seen", { ascending: false })
        .limit(24);
      if (onlineError) throw onlineError;
      return new Response(JSON.stringify({ ok: true, online: online ?? [] }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (action === "load") {
      const { data, error } = await admin.from("telegram_characters")
        .select("x,y,hp")
        .eq("telegram_id", user.id)
        .maybeSingle();
      if (error) throw error;
      if (!data) {
        const { error: insertError } = await admin.from("telegram_characters")
          .insert(identity);
        if (insertError && insertError.code !== "23505") throw insertError;
      } else {
        const { error: updateError } = await admin.from("telegram_characters")
          .update({
            username: identity.username,
            first_name: identity.first_name,
            last_name: identity.last_name,
          })
          .eq("telegram_id", user.id);
        if (updateError) throw updateError;
      }
      return new Response(JSON.stringify({ user, character: data ?? null }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (action === "city-load") {
      const [{ data: city, error: cityError }, { data: events, error: eventsError }, { data: leaders, error: leadersError }, { data: personal, error: personalError }] = await Promise.all([
        admin.from("city_state").select("city_name,wood,stone,knowledge,population,houses,libraries,workshops,level,updated_at").eq("id", 1).single(),
        admin.from("city_events").select("id,display_name,action,message,created_at").order("created_at", { ascending: false }).limit(15),
        admin.from("city_contributions").select("display_name,wood_gathered,stone_gathered,knowledge_added,buildings_built,total_actions,reputation").order("total_actions", { ascending: false }).order("reputation", { ascending: false }).limit(10),
        admin.from("city_contributions").select("wood_gathered,stone_gathered,knowledge_added,buildings_built,total_actions,reputation").eq("telegram_id", user.id).maybeSingle(),
      ]);
      if (cityError) throw cityError;
      if (eventsError) throw eventsError;
      if (leadersError) throw leadersError;
      if (personalError) throw personalError;
      const { data: online, error: onlineError } = await admin.from("city_presence")
        .select("display_name,activity,last_seen")
        .gt("last_seen", new Date(Date.now() - 60000).toISOString())
        .order("last_seen", { ascending: false })
        .limit(24);
      if (onlineError) throw onlineError;
      const today = new Date().toISOString().slice(0, 10);
      const { error: dailySeedError } = await admin.from("city_daily_progress")
        .upsert({ telegram_id: user.id, task_date: today }, { onConflict: "telegram_id,task_date", ignoreDuplicates: true });
      if (dailySeedError) throw dailySeedError;
      const { data: daily, error: dailyError } = await admin.from("city_daily_progress")
        .select("gather_actions,buildings_built,research_actions,claimed_gather,claimed_builder,claimed_scholar")
        .eq("telegram_id", user.id).eq("task_date", today).single();
      if (dailyError) throw dailyError;
      return new Response(JSON.stringify({ city, events: events ?? [], leaders: leaders ?? [], personal: personal ?? null, daily, online: online ?? [] }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (action === "city-action") {
      const cityAction = typeof bodyCityAction === "string" ? bodyCityAction : "";
      if (!["gather_wood", "gather_stone", "research", "build_house", "build_library", "build_workshop"].includes(cityAction)) {
        return new Response(JSON.stringify({ error: "Invalid city action" }), {
          status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      const { data: city, error } = await admin.rpc("city_action", {
        p_telegram_id: user.id,
        p_display_name: displayName,
        p_action: cityAction,
      });
      if (error) throw error;
      return new Response(JSON.stringify({ ok: true, city }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (action === "claim-daily") {
      const taskKey = typeof bodyCityAction === "string" ? bodyCityAction : "";
      if (!["gather", "builder", "scholar"].includes(taskKey)) {
        return new Response(JSON.stringify({ error: "Некорректное ежедневное поручение" }), {
          status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      const { data: city, error } = await admin.rpc("claim_city_daily_task", {
        p_telegram_id: user.id,
        p_display_name: displayName,
        p_task_key: taskKey,
      });
      if (error) throw error;
      return new Response(JSON.stringify({ ok: true, city }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (action === "combat") {
      const dx = Number(movement?.dx ?? 0);
      const dy = Number(movement?.dy ?? 0);
      if (!Number.isFinite(dx) || !Number.isFinite(dy) || Math.abs(dx) > 1 || Math.abs(dy) > 1) {
        return new Response(JSON.stringify({ error: "Invalid combat input" }), {
          status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      const { data, error } = await admin.rpc("combat_tick", {
        p_telegram_id: user.id,
        p_dx: dx,
        p_dy: dy,
        p_attack: attack === true,
      });
      if (error) throw error;
      return new Response(JSON.stringify({ ok: true, world: data }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (action === "move") {
      const dx = Number(movement?.dx);
      const dy = Number(movement?.dy);
      if (!Number.isFinite(dx) || !Number.isFinite(dy) || Math.abs(dx) > 1 || Math.abs(dy) > 1) {
        return new Response(JSON.stringify({ error: "Invalid movement input" }), {
          status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      const { data, error } = await admin.rpc("move_telegram_character", {
        p_telegram_id: user.id,
        p_dx: dx,
        p_dy: dy,
      });
      if (error) throw error;
      return new Response(JSON.stringify({ ok: true, character: data }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (action === "save") {
      // Client saves may refresh public profile fields, but cannot overwrite server-owned position or health.
      const { error } = await admin.from("telegram_characters").update({
        username: identity.username,
        first_name: identity.first_name,
        last_name: identity.last_name,
        updated_at: new Date().toISOString(),
      }).eq("telegram_id", user.id);
      if (error) throw error;
      return new Response(JSON.stringify({ ok: true }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    return new Response(JSON.stringify({ error: "Unknown action" }), {
      status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error) {
    console.error("telegram-player:", error);
    const message = error instanceof Error ? error.message : "Internal error";
    const status = message.includes("signature") || message.includes("Telegram user") ||
      message.includes("auth") || message.includes("expired") ? 401 : 500;
    return new Response(JSON.stringify({ error: message }), {
      status, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
