import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { asc, desc, eq } from "drizzle-orm";
import * as schema from "./schema";

export const CURRENCIES = [
  "CNY", "USD", "EUR", "JPY", "GBP", "HKD", "KRW", "AUD", "CAD", "CHF",
  "SGD", "NZD", "THB", "MYR", "INR", "RUB", "AED", "TWD",
] as const;

const currencyEnum = z.enum(CURRENCIES);
const statusEnum = z.enum(["pending", "transit", "delivering", "pickup", "signed"]);

const weatherSchema = z.object({
  cityName: z.string(),
  timezone: z.string(),
  current: z.object({
    time: z.string(),
    temp: z.number(),
    feels: z.number(),
    humidity: z.number(),
    code: z.number(),
    wind: z.number(),
  }),
  hourly: z.array(z.object({
    time: z.string(), temp: z.number(), code: z.number(), precip: z.number().nullable(),
  })),
  daily: z.array(z.object({
    date: z.string(), code: z.number(), max: z.number(), min: z.number(),
    precip: z.number().nullable(), sunrise: z.string(), sunset: z.string(),
  })),
});

const fxSchema = z.object({
  base: z.string(),
  rateDate: z.string(),
  rates: z.array(z.object({
    code: z.string(),
    displayRate: z.number(),
    changePct: z.number().nullable(),
    series: z.array(z.object({ date: z.string(), value: z.number() })),
  })),
});

type Weather = z.infer<typeof weatherSchema>;
type Fx = z.infer<typeof fxSchema>;

const DEFAULT_SETTINGS = {
  id: 1,
  cityName: "北京",
  cityAdmin: "北京市 · 中国",
  latitude: 39.9075,
  longitude: 116.39723,
  timezone: "Asia/Shanghai",
  baseCurrency: "CNY",
  watched: JSON.stringify(["USD", "EUR", "JPY", "GBP", "HKD"]),
};

async function getSettings(ctx: Ctx) {
  const db = ctx.db<typeof schema>();
  const rows = await db.select().from(schema.settings).where(eq(schema.settings.id, 1));
  if (rows[0]) return rows[0];
  await db.insert(schema.settings).values(DEFAULT_SETTINGS);
  return { ...DEFAULT_SETTINGS };
}

async function getSnapshot<T>(ctx: Ctx, key: string, parse: (v: unknown) => T) {
  const db = ctx.db<typeof schema>();
  const rows = await db.select().from(schema.snapshots).where(eq(schema.snapshots.key, key));
  const row = rows[0];
  if (!row) return { data: null as T | null, fetchedAt: null as string | null, error: null as string | null };
  try {
    return { data: parse(JSON.parse(row.payload)), fetchedAt: row.fetchedAt.toISOString(), error: row.error };
  } catch {
    return { data: null as T | null, fetchedAt: row.fetchedAt.toISOString(), error: row.error };
  }
}

async function saveSnapshot(ctx: Ctx, key: string, payload: unknown) {
  const db = ctx.db<typeof schema>();
  const values = { key, payload: JSON.stringify(payload), fetchedAt: new Date(), error: null };
  await db.insert(schema.snapshots).values(values)
    .onConflictDoUpdate({ target: schema.snapshots.key, set: values });
}

async function markSnapshotError(ctx: Ctx, key: string, message: string) {
  const db = ctx.db<typeof schema>();
  const rows = await db.select().from(schema.snapshots).where(eq(schema.snapshots.key, key));
  if (rows[0]) {
    await db.update(schema.snapshots).set({ error: message }).where(eq(schema.snapshots.key, key));
  } else {
    await db.insert(schema.snapshots).values({
      key, payload: "null", fetchedAt: new Date(), error: message,
    });
  }
}

async function fetchJson(url: string): Promise<unknown> {
  const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`数据源返回 ${res.status}`);
  return res.json();
}

function num(v: unknown, fallback = 0): number {
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}
function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}
function arr(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}
function rec(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
}

async function fetchWeather(ctx: Ctx): Promise<Weather> {
  const s = await getSettings(ctx);
  const url = "https://api.open-meteo.com/v1/forecast"
    + `?latitude=${s.latitude}&longitude=${s.longitude}`
    + "&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m"
    + "&hourly=temperature_2m,weather_code,precipitation_probability"
    + "&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset"
    + `&timezone=${encodeURIComponent(s.timezone)}&forecast_days=7`;
  const raw = rec(await fetchJson(url));
  const cur = rec(raw.current);
  const hourlyRaw = rec(raw.hourly);
  const hTimes = arr(hourlyRaw.time).map(str);
  const hTemps = arr(hourlyRaw.temperature_2m);
  const hCodes = arr(hourlyRaw.weather_code);
  const hPrecip = arr(hourlyRaw.precipitation_probability);
  const curTime = str(cur.time);
  const hourly = hTimes
    .map((time, i) => ({
      time,
      temp: num(hTemps[i]),
      code: num(hCodes[i]),
      precip: typeof hPrecip[i] === "number" ? (hPrecip[i] as number) : null,
    }))
    .filter((h) => h.time >= curTime.slice(0, 13))
    .slice(0, 12);
  const dailyRaw = rec(raw.daily);
  const dDates = arr(dailyRaw.time).map(str);
  const daily = dDates.map((date, i) => ({
    date,
    code: num(arr(dailyRaw.weather_code)[i]),
    max: num(arr(dailyRaw.temperature_2m_max)[i]),
    min: num(arr(dailyRaw.temperature_2m_min)[i]),
    precip: typeof arr(dailyRaw.precipitation_probability_max)[i] === "number"
      ? (arr(dailyRaw.precipitation_probability_max)[i] as number) : null,
    sunrise: str(arr(dailyRaw.sunrise)[i]),
    sunset: str(arr(dailyRaw.sunset)[i]),
  }));
  if (!curTime || daily.length === 0) throw new Error("天气数据为空");
  return {
    cityName: s.cityName,
    timezone: s.timezone,
    current: {
      time: curTime,
      temp: num(cur.temperature_2m),
      feels: num(cur.apparent_temperature),
      humidity: num(cur.relative_humidity_2m),
      code: num(cur.weather_code),
      wind: num(cur.wind_speed_10m),
    },
    hourly,
    daily,
  };
}

async function fetchFx(ctx: Ctx): Promise<Fx> {
  const s = await getSettings(ctx);
  const watched = (JSON.parse(s.watched) as string[]).filter((c) => c !== s.baseCurrency);
  if (watched.length === 0) throw new Error("还没有关注的货币");
  const end = new Date();
  const start = new Date(end.getTime() - 13 * 86400000);
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const url = `https://api.frankfurter.dev/v1/${iso(start)}..${iso(end)}`
    + `?base=${s.baseCurrency}&symbols=${watched.join(",")}`;
  const raw = rec(await fetchJson(url));
  const ratesByDate = rec(raw.rates);
  const dates = Object.keys(ratesByDate).sort();
  const lastDate = dates[dates.length - 1];
  if (!lastDate) throw new Error("汇率数据为空");
  const rates = watched.map((code) => {
    const series = dates
      .map((date) => {
        const r = num(rec(ratesByDate[date])[code], NaN);
        return Number.isFinite(r) && r > 0 ? { date, value: 1 / r } : null;
      })
      .filter((p): p is { date: string; value: number } => p !== null);
    const latest = series[series.length - 1];
    const prev = series[series.length - 2];
    return {
      code,
      displayRate: latest?.value ?? 0,
      changePct: latest && prev ? ((latest.value - prev.value) / prev.value) * 100 : null,
      series,
    };
  }).filter((r) => r.displayRate > 0);
  if (rates.length === 0) throw new Error("汇率数据为空");
  return { base: s.baseCurrency, rateDate: lastDate, rates };
}

const parcelOut = z.object({
  id: z.number(), name: z.string(), carrier: z.string(), trackingNo: z.string(),
  status: statusEnum, expectedDate: z.string().nullable(), pickup: z.string(),
  note: z.string(), signedAt: z.string().nullable(),
});

const parcelFields = {
  name: z.string().trim().min(1, "给包裹起个名字").max(60),
  carrier: z.string().trim().max(30).default(""),
  trackingNo: z.string().trim().max(60).default(""),
  status: statusEnum.default("transit"),
  expectedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null),
  pickup: z.string().trim().max(80).default(""),
  note: z.string().trim().max(200).default(""),
};

export const Actions = {
  getState: defineAction({
    description: "读取晨间台全部状态：城市与货币设置、天气与汇率快照、包裹清单、盖章记录。",
    request: z.object({}),
    response: z.object({
      settings: z.object({
        cityName: z.string(), cityAdmin: z.string(), latitude: z.number(),
        longitude: z.number(), timezone: z.string(), baseCurrency: z.string(),
        watched: z.array(z.string()),
      }),
      weather: weatherSchema.nullable(),
      weatherFetchedAt: z.string().nullable(),
      weatherError: z.string().nullable(),
      fx: fxSchema.nullable(),
      fxFetchedAt: z.string().nullable(),
      fxError: z.string().nullable(),
      parcels: z.array(parcelOut),
      stamps: z.array(z.object({ date: z.string(), note: z.string() })),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const s = await getSettings(ctx);
      const weather = await getSnapshot(ctx, "weather", (v) => weatherSchema.parse(v));
      const fx = await getSnapshot(ctx, "fx", (v) => fxSchema.parse(v));
      const parcelRows = await db.select().from(schema.parcels).orderBy(desc(schema.parcels.id));
      const stampRows = await db.select().from(schema.stamps).orderBy(desc(schema.stamps.date));
      return {
        settings: {
          cityName: s.cityName, cityAdmin: s.cityAdmin, latitude: s.latitude,
          longitude: s.longitude, timezone: s.timezone, baseCurrency: s.baseCurrency,
          watched: JSON.parse(s.watched) as string[],
        },
        weather: weather.data,
        weatherFetchedAt: weather.fetchedAt,
        weatherError: weather.error,
        fx: fx.data,
        fxFetchedAt: fx.fetchedAt,
        fxError: fx.error,
        parcels: parcelRows.map((p) => ({
          id: p.id, name: p.name, carrier: p.carrier, trackingNo: p.trackingNo,
          status: p.status, expectedDate: p.expectedDate, pickup: p.pickup,
          note: p.note, signedAt: p.signedAt,
        })),
        stamps: stampRows.map((s2) => ({ date: s2.date, note: s2.note })),
      };
    },
  }),

  refreshWeather: defineAction({
    description: "从 Open-Meteo 刷新当前城市天气并保存快照；失败时保留旧快照并记录原因。",
    request: z.object({}),
    response: z.object({ ok: z.boolean(), error: z.string().nullable() }),
    async handler(ctx) {
      try {
        const weather = await fetchWeather(ctx);
        await saveSnapshot(ctx, "weather", weather);
        ctx.invalidateQueries();
        return { ok: true, error: null };
      } catch (e) {
        const message = e instanceof Error ? e.message : "天气刷新失败";
        await markSnapshotError(ctx, "weather", message);
        ctx.invalidateQueries();
        return { ok: false, error: message };
      }
    },
  }),

  refreshFx: defineAction({
    description: "从 Frankfurter（欧洲央行参考价）刷新关注货币汇率与近两周走势并保存快照。",
    request: z.object({}),
    response: z.object({ ok: z.boolean(), error: z.string().nullable() }),
    async handler(ctx) {
      try {
        const fx = await fetchFx(ctx);
        await saveSnapshot(ctx, "fx", fx);
        ctx.invalidateQueries();
        return { ok: true, error: null };
      } catch (e) {
        const message = e instanceof Error ? e.message : "汇率刷新失败";
        await markSnapshotError(ctx, "fx", message);
        ctx.invalidateQueries();
        return { ok: false, error: message };
      }
    },
  }),

  searchCity: defineAction({
    description: "按名称搜索城市（Open-Meteo 地理编码），返回候选城市供选择。",
    request: z.object({ query: z.string().trim().min(1).max(60) }),
    response: z.object({
      cities: z.array(z.object({
        name: z.string(), admin: z.string(), latitude: z.number(),
        longitude: z.number(), timezone: z.string(),
      })),
    }),
    async handler(_ctx, args) {
      const url = "https://geocoding-api.open-meteo.com/v1/search"
        + `?name=${encodeURIComponent(args.query)}&count=8&language=zh&format=json`;
      const raw = rec(await fetchJson(url));
      const cities = arr(raw.results).map((r) => {
        const c = rec(r);
        const admin = [str(c.admin1), str(c.country)].filter(Boolean).join(" · ");
        return {
          name: str(c.name), admin,
          latitude: num(c.latitude), longitude: num(c.longitude),
          timezone: str(c.timezone) || "Asia/Shanghai",
        };
      }).filter((c) => c.name);
      return { cities };
    },
  }),

  saveCity: defineAction({
    description: "保存所选城市为天气城市，并清掉旧城市天气快照。",
    request: z.object({
      name: z.string().trim().min(1).max(60),
      admin: z.string().trim().max(80),
      latitude: z.number().min(-90).max(90),
      longitude: z.number().min(-180).max(180),
      timezone: z.string().trim().min(1).max(60),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      await getSettings(ctx);
      await db.update(schema.settings).set({
        cityName: args.name, cityAdmin: args.admin, latitude: args.latitude,
        longitude: args.longitude, timezone: args.timezone,
      }).where(eq(schema.settings.id, 1));
      await db.delete(schema.snapshots).where(eq(schema.snapshots.key, "weather"));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  saveCurrencies: defineAction({
    description: "保存基准货币与关注货币列表，并清掉旧汇率快照。",
    request: z.object({
      base: currencyEnum,
      watched: z.array(currencyEnum).max(10),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      await getSettings(ctx);
      const watched = [...new Set(args.watched)].filter((c) => c !== args.base);
      await db.update(schema.settings).set({
        baseCurrency: args.base, watched: JSON.stringify(watched),
      }).where(eq(schema.settings.id, 1));
      await db.delete(schema.snapshots).where(eq(schema.snapshots.key, "fx"));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  addParcel: defineAction({
    description: "登记一个待收包裹（手动记录状态与取件信息）。",
    request: z.object(parcelFields),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [row] = await db.insert(schema.parcels).values({
        ...args,
        signedAt: args.status === "signed" ? new Date().toISOString().slice(0, 10) : null,
      }).returning();
      if (!row) throw new Error("登记失败，请重试");
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),

  updateParcel: defineAction({
    description: "修改一个包裹的名称、快递、状态、预计到达与取件信息。",
    request: z.object({ id: z.number().int().positive(), ...parcelFields }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const { id, ...fields } = args;
      const rows = await db.select().from(schema.parcels).where(eq(schema.parcels.id, id));
      const old = rows[0];
      if (!old) throw new Error("包裹不存在");
      await db.update(schema.parcels).set({
        ...fields,
        signedAt: fields.status === "signed"
          ? (old.signedAt ?? new Date().toISOString().slice(0, 10))
          : null,
      }).where(eq(schema.parcels.id, id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  setParcelStatus: defineAction({
    description: "推进包裹状态；签收时记录签收日期，撤销签收时清掉。",
    request: z.object({
      id: z.number().int().positive(),
      status: statusEnum,
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      await db.update(schema.parcels).set({
        status: args.status,
        signedAt: args.status === "signed" ? args.date : null,
      }).where(eq(schema.parcels.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteParcel: defineAction({
    description: "删除一个包裹记录。",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      await db.delete(schema.parcels).where(eq(schema.parcels.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  stampDay: defineAction({
    description: "为某一天盖上晨章（可附一句晨间备注），同一天重复盖只更新备注。",
    request: z.object({
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      note: z.string().trim().max(60).default(""),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      await db.insert(schema.stamps).values({ date: args.date, note: args.note })
        .onConflictDoUpdate({ target: schema.stamps.date, set: { note: args.note } });
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  removeStamp: defineAction({
    description: "撤掉某一天的晨章。",
    request: z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      await db.delete(schema.stamps).where(eq(schema.stamps.date, args.date));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  listStamps: defineAction({
    description: "按日期列出全部晨章记录（供日历核对）。",
    request: z.object({}),
    response: z.object({
      stamps: z.array(z.object({ date: z.string(), note: z.string() })),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.stamps).orderBy(asc(schema.stamps.date));
      return { stamps: rows.map((r) => ({ date: r.date, note: r.note })) };
    },
  }),
} satisfies ActionsModule;
