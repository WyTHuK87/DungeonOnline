import { createClient } from "https://esm.sh/@supabase/supabase-js@2.91.0";

const encoder = new TextEncoder();
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

async function hmac(keyBytes: Uint8Array, message: string) {
  const key = await crypto.subtle.importKey(
    "raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(message)));
}

function hex(bytes: Uint8Array) {
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function verifyInitData(initData: string, botToken: string) {
  if (!initData || initData.length > 8192) throw new Error("Telegram session is missing");
  const params = new URLSearchParams(initData);
  const receivedHash = params.get("hash");
  if (!receivedHash) throw new Error("Telegram signature is missing");
  params.delete("hash");
  const checkString = [...params.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
  const secret = await hmac(encoder.encode("WebAppData"), botToken);
  const signingKey = await crypto.subtle.importKey(
    "raw", secret, { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const actual = hex(new Uint8Array(await crypto.subtle.sign(
    "HMAC", signingKey, encoder.encode(checkString),
  )));
  if (!safeEqual(actual, receivedHash.toLowerCase())) throw new Error("Invalid Telegram signature");

  const authDate = Number(params.get("auth_date"));
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(authDate) || authDate > now + 300 || now - authDate > 86400) {
    throw new Error("Telegram session expired. Reopen the Mini App.");
  }
  const user = JSON.parse(params.get("user") || "null");
  if (!user || !Number.isSafeInteger(user.id) || user.id <= 0) {
    throw new Error("Telegram user is missing");
  }
  return user as { id: number; username?: string; first_name?: string; last_name?: string };
}

function send(socket: WebSocket, value: unknown) {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(value));
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  const upgrade = (req.headers.get("upgrade") || "").toLowerCase();
  if (upgrade !== "websocket") {
    return new Response(JSON.stringify({ error: "WebSocket upgrade required" }), {
      status: 426,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  try {
    const url = new URL(req.url);
    const initData = url.searchParams.get("initData") || "";
    const botToken = Deno.env.get("TELEGRAM_BOT_TOKEN");
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!botToken || !supabaseUrl || !serviceKey) throw new Error("Adventure backend is not configured");

    const user = await verifyInitData(initData, botToken);
    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const displayName = user.username
      ? "@" + user.username
      : (user.first_name || "Путник").slice(0, 40);

    const { error: identityError } = await admin.from("telegram_characters").upsert({
      telegram_id: user.id,
      username: user.username ?? null,
      first_name: user.first_name ?? null,
      last_name: user.last_name ?? null,
    }, { onConflict: "telegram_id" });
    if (identityError) throw identityError;

    let { data: player, error: playerError } = await admin.from("adventure_players")
      .select("*").eq("telegram_id", user.id).maybeSingle();
    if (playerError) throw playerError;

    if (!player) {
      const inserted = await admin.from("adventure_players").insert({
        telegram_id: user.id,
        display_name: displayName,
        x: 17,
        y: 555,
        hp: 100,
      }).select("*").single();
      if (inserted.error) throw inserted.error;
      player = inserted.data;
    } else {
      const updated = await admin.from("adventure_players").update({
        display_name: displayName,
        updated_at: new Date().toISOString(),
      }).eq("telegram_id", user.id).select("*").single();
      if (updated.error) throw updated.error;
      player = updated.data;
    }

    const instanceId = Number(player.instance_id);
    const topic = "wtf-adventure:world";

    const broadcast = async (payload: unknown) => {
      const channel = admin.channel(topic, { config: { private: true } });
      await channel.httpSend("game_event", payload);
    };

    const onlinePlayers = async () => {
      const cutoff = new Date(Date.now() - 60000).toISOString();
      const { data, error } = await admin.from("adventure_presence")
        .select("telegram_id,instance_id,display_name,x,y,map_id,activity,last_seen")
        .gt("last_seen", cutoff)
        .order("last_seen", { ascending: false })
        .limit(40);
      if (error) throw error;
      return data ?? [];
    };

    const { socket, response } = Deno.upgradeWebSocket(req);
    let introduced = false;
    let ready = false;
    let lastPresenceWrite = Date.now();
    let closedResolve: (() => void) | null = null;
    const closed = new Promise<void>((resolve) => { closedResolve = resolve; });
    (globalThis as unknown as { EdgeRuntime?: { waitUntil: (p: Promise<unknown>) => void } })
      .EdgeRuntime?.waitUntil(closed);

    const updatePresence = async (activity = "Исследует мир") => {
      const { error } = await admin.from("adventure_presence").upsert({
        telegram_id: user.id,
        instance_id: instanceId,
        display_name: displayName,
        map_id: player.map_id,
        x: player.x,
        y: player.y,
        activity,
        last_seen: new Date().toISOString(),
      }, { onConflict: "telegram_id" });
      if (error) throw error;
    };

    const playerPacket = () => ({
      instance: instanceId,
      username: displayName,
      x: player.x,
      y: player.y,
      kind: 0,
      rights: 0,
      hitPoints: [player.hp, player.max_hp],
      mana: [player.mana, player.max_mana],
      experience: player.experience,
      level: player.level,
      lastLogin: player.updated_at,
      pvpKills: player.pvp_kills,
      pvpDeaths: player.pvp_deaths,
    });

    const sendOnline = async () => {
      const players = await onlinePlayers();
      send(socket, { type: "online", players });
      if (ready) send(socket, [17, players.length]);
      await broadcast({ kind: "online", players });
    };

    socket.onopen = async () => {
      try {
        await updatePresence();
        await sendOnline();
      } catch (error) {
        console.error("presence init:", error);
        socket.close(1011, "Could not initialize player presence");
      }
    };

    socket.onmessage = async (event) => {
      try {
        const message = JSON.parse(String(event.data));
        if (message?.type === "client") {
          send(socket, [0, [instanceId, false]]);
          return;
        }

        if (message?.type === "heartbeat") {
          await updatePresence(typeof message.activity === "string" ? message.activity.slice(0, 48) : undefined);
          await sendOnline();
          return;
        }

        if (message?.type !== "packet") return;
        const packet = Number(message.packet);
        const data = message.data;

        if (packet === 1 && !introduced) {
          introduced = true;
          send(socket, [2, playerPacket()]);
          return;
        }

        if (packet === 7 && introduced) {
          ready = true;
          await updatePresence();
          const { data: npcRows, error: npcError } = await admin.from("adventure_entities")
            .select("entity_id")
            .eq("map_id", player.map_id)
            .eq("entity_type", "npc")
            .limit(100);
          if (npcError) throw npcError;
          send(socket, [4, (npcRows || []).map((row) => Number(row.entity_id))]);

          // Initialize the original client interfaces with server-owned state.
          // Empty slots are explicit so inventory/profile windows can open safely
          // while persistent item and quest records are populated in later steps.
          const emptySlot = () => ({
            name: null,
            count: -1,
            ability: -1,
            abilityLevel: -1,
            edible: false,
            equippable: false,
          });
          const equipmentSlots = ["armour", "weapon", "pendant", "ring", "boots"];
          const savedEquipment = player.equipment ?? {};
          const equipmentInfo = equipmentSlots.map((slot, index) => {
            const item = Array.isArray(savedEquipment)
              ? savedEquipment[index]
              : savedEquipment[slot];
            if (Array.isArray(item)) {
              return [
                item[0] ?? null,
                item[1] ?? null,
                item[2] ?? -1,
                item[3] ?? null,
                item[4] ?? -1,
              ];
            }
            if (item && typeof item === "object") {
              return [
                item.name ?? null,
                item.string ?? item.description ?? null,
                item.count ?? -1,
                item.ability ?? null,
                item.abilityLevel ?? -1,
              ];
            }
            return [null, null, -1, null, -1];
          });
          const savedInventory = Array.isArray(player.inventory) ? player.inventory : [];
          const inventoryInfo = Array.from({ length: Math.max(20, savedInventory.length) }, (_, index) => {
            const item = savedInventory[index];
            if (!item || typeof item !== "object") return emptySlot();
            return {
              name: item.name ?? null,
              count: Number.isFinite(Number(item.count)) ? Number(item.count) : -1,
              ability: item.ability ?? -1,
              abilityLevel: item.abilityLevel ?? -1,
              edible: Boolean(item.edible),
              equippable: Boolean(item.equippable),
            };
          });
          send(socket, [6, 0, equipmentInfo]);
          send(socket, [22, 0, [inventoryInfo.length, inventoryInfo]]);
          send(socket, [25, 0, {
            quests: Array.isArray(player.quests) ? player.quests : [],
            achievements: Array.isArray(player.achievements) ? player.achievements : [],
          }]);

          await sendOnline();
          return;
        }

        if (!introduced || !ready) return;

        if (packet === 5 && Array.isArray(data)) {
          const ids = data.map((id) => String(id)).filter((id) => /^\d+$/.test(id));
          if (ids.length) {
            const { data: entities, error } = await admin.from("adventure_entities")
              .select("entity_id,state")
              .eq("map_id", player.map_id)
              .eq("entity_type", "npc")
              .in("entity_id", ids);
            if (error) throw error;
            for (const entity of entities || []) send(socket, [3, entity.state]);
          }
          return;
        }

        if (packet === 13 && Array.isArray(data) && Number(data[0]) === 0) {
          const targetId = String(data[1] ?? "");
          if (!/^\d+$/.test(targetId)) return;
          const { data: npc, error } = await admin.from("adventure_entities")
            .select("state")
            .eq("map_id", player.map_id)
            .eq("entity_type", "npc")
            .eq("entity_id", targetId)
            .maybeSingle();
          if (error) throw error;
          if (!npc?.state) return;
          const npcState = npc.state;
          const distance = Math.abs(Number(player.x) - Number(npcState.x))
            + Math.abs(Number(player.y) - Number(npcState.y));
          if (distance > 2) return;
          const dialogue = Array.isArray(npcState.text)
            ? npcState.text
            : (typeof npcState.text === "string" ? [npcState.text] : ["Привет, путник. Осмотрись вокруг!"]);
          send(socket, [32, 0, { id: Number(targetId), text: dialogue }]);
          return;
        }

        if (packet === 9 && Array.isArray(data) && Number(data[0]) === 2) {
          const targetX = Number(data[1]);
          const targetY = Number(data[2]);
          const dx = targetX - Number(player.x);
          const dy = targetY - Number(player.y);
          if (!Number.isInteger(dx) || !Number.isInteger(dy)) return;

          const { data: moved, error } = await admin.rpc("wtf_adventure_move", {
            p_telegram_id: user.id,
            p_dx: dx,
            p_dy: dy,
          });
          if (error) throw error;

          if (moved?.ok) {
            player = { ...player, x: moved.x, y: moved.y };
            const packetData = [9, [4, [instanceId, moved.x, moved.y, false, false]]];
            send(socket, packetData);
            if (Date.now() - lastPresenceWrite > 2000) {
              await updatePresence();
              lastPresenceWrite = Date.now();
            }
            await broadcast({ packet: packetData, kind: "movement", telegram_id: user.id });
          } else {
            send(socket, [9, [4, [instanceId, player.x, player.y, true, false]]]);
          }
          return;
        }

        if (packet === 20) {
          const text = Array.isArray(data) ? String(data[0] ?? "") : String(data ?? "");
          const { data: chat, error } = await admin.rpc("wtf_adventure_chat", {
            p_telegram_id: user.id,
            p_message: text,
          });
          if (error) {
            send(socket, [26, 2, error.message.slice(0, 120)]);
            return;
          }
          const packetData = [20, {
            id: instanceId,
            name: displayName,
            withBubble: false,
            text: chat.message,
            duration: 7000,
          }];
          send(socket, packetData);
          await broadcast({ packet: packetData, kind: "chat", telegram_id: user.id });
        }
      } catch (error) {
        console.error("wtf-adventure message:", error);
        send(socket, { type: "error", message: error instanceof Error ? error.message : "Adventure server error" });
      }
    };

    socket.onerror = (event) => console.error("wtf-adventure websocket:", event);
    socket.onclose = async () => {
      try {
        await admin.from("adventure_presence").delete().eq("telegram_id", user.id);
        const players = await onlinePlayers();
        await broadcast({ kind: "presence", telegram_id: user.id, online: false });
        await broadcast({ kind: "online", players });
      } catch (error) {
        console.error("presence cleanup:", error);
      } finally {
        closedResolve?.();
      }
    };

    return response;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unauthorized";
    const status = message.includes("signature") || message.includes("Telegram") || message.includes("expired") ? 401 : 500;
    return new Response(JSON.stringify({ error: message }), {
      status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
