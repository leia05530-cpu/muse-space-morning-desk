import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaTopScrim } from "@hatch/space-sdk/client";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";
import {
  ArrowLeftRight, CalendarDays, Check, ChevronLeft, ChevronRight, Cloud,
  CloudDrizzle, CloudFog, CloudHail, CloudLightning, CloudRain, CloudSnow,
  CloudSun, Droplets, MapPin, Package, PackageCheck, Pencil, Plus,
  RefreshCw, Search, Stamp, Sun, Sunrise, Sunset, Trash2, Truck, Umbrella,
  Wind, X,
} from "lucide-react";

const FIELDS = actionFields<typeof Actions>();

type State = ApiResponse<typeof api, "getState">;
type Parcel = State["parcels"][number];
type FxRate = NonNullable<State["fx"]>["rates"][number];
type Status = Parcel["status"];

const CURRENCY_INFO: Record<string, { name: string; symbol: string }> = {
  CNY: { name: "人民币", symbol: "¥" }, USD: { name: "美元", symbol: "$" },
  EUR: { name: "欧元", symbol: "€" }, JPY: { name: "日元", symbol: "¥" },
  GBP: { name: "英镑", symbol: "£" }, HKD: { name: "港币", symbol: "HK$" },
  KRW: { name: "韩元", symbol: "₩" }, AUD: { name: "澳元", symbol: "A$" },
  CAD: { name: "加元", symbol: "C$" }, CHF: { name: "瑞士法郎", symbol: "Fr" },
  SGD: { name: "新加坡元", symbol: "S$" }, NZD: { name: "新西兰元", symbol: "NZ$" },
  THB: { name: "泰铢", symbol: "฿" }, MYR: { name: "马来西亚林吉特", symbol: "RM" },
  INR: { name: "印度卢比", symbol: "₹" }, RUB: { name: "卢布", symbol: "₽" },
  AED: { name: "阿联酋迪拉姆", symbol: "د.إ" }, TWD: { name: "新台币", symbol: "NT$" },
};
const ALL_CURRENCIES = Object.keys(CURRENCY_INFO);

const STATUS_LABEL: Record<Status, string> = {
  pending: "待发货", transit: "运输中", delivering: "派送中",
  pickup: "待取件", signed: "已签收",
};
const STATUS_NEXT: Partial<Record<Status, Status>> = {
  pending: "transit", transit: "delivering", delivering: "pickup",
};
const CARRIERS = ["顺丰", "京东物流", "中通", "圆通", "申通", "韵达", "极兔", "邮政 EMS", "菜鸟", "其他"];

function weatherKind(code: number): { label: string; Icon: typeof Sun } {
  if (code === 0) return { label: "晴", Icon: Sun };
  if (code === 1) return { label: "晴间多云", Icon: CloudSun };
  if (code === 2) return { label: "多云", Icon: CloudSun };
  if (code === 3) return { label: "阴", Icon: Cloud };
  if (code === 45 || code === 48) return { label: "雾", Icon: CloudFog };
  if (code >= 51 && code <= 57) return { label: "毛毛雨", Icon: CloudDrizzle };
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return { label: "雨", Icon: CloudRain };
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return { label: "雪", Icon: CloudSnow };
  if (code === 96 || code === 99) return { label: "雷雨冰雹", Icon: CloudHail };
  if (code >= 95) return { label: "雷阵雨", Icon: CloudLightning };
  return { label: "多云", Icon: Cloud };
}

function localDate(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function parseDate(s: string): Date {
  return new Date(`${s}T00:00:00`);
}
function fmtDay(s: string): string {
  const d = parseDate(s);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}
function weekday(s: string): string {
  return ["周日", "周一", "周二", "周三", "周四", "周五", "周六"][parseDate(s).getDay()] ?? "";
}
function fmtRate(v: number): string {
  if (v >= 100) return v.toFixed(2);
  if (v >= 1) return v.toFixed(4);
  return v.toFixed(5);
}
function timeAgo(iso: string | null): string {
  if (!iso) return "尚未更新";
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 1) return "刚刚更新";
  if (mins < 60) return `${mins} 分钟前更新`;
  const h = Math.floor(mins / 60);
  if (h < 24) return `${h} 小时前更新`;
  return `${Math.floor(h / 24)} 天前更新`;
}

export function App() {
  const queryClient = useQueryClient();
  const state = useQuery({ queryKey: ["state"], queryFn: () => api.getState({}) });
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["state"] });
  const [notice, setNotice] = useState("");

  const refreshWeather = useMutation({
    mutationFn: () => api.refreshWeather({}),
    onSuccess: (r) => { if (!r.ok) setNotice(`天气没刷上：${r.error ?? "稍后再试"}`); },
    onError: () => setNotice("天气刷新失败，稍后再试"),
    onSettled: invalidate,
  });
  const refreshFx = useMutation({
    mutationFn: () => api.refreshFx({}),
    onSuccess: (r) => { if (!r.ok) setNotice(`汇率没刷上：${r.error ?? "稍后再试"}`); },
    onError: () => setNotice("汇率刷新失败，稍后再试"),
    onSettled: invalidate,
  });

  const autoRef = useRef(false);
  const data = state.data;
  useEffect(() => {
    if (!data || autoRef.current) return;
    autoRef.current = true;
    const wStale = !data.weather || !data.weatherFetchedAt
      || Date.now() - new Date(data.weatherFetchedAt).getTime() > 30 * 60000;
    const fxStale = !data.fx || !data.fxFetchedAt
      || localDate(new Date(data.fxFetchedAt)) !== localDate();
    if (wStale) refreshWeather.mutate();
    if (fxStale && data.settings.watched.length > 0) refreshFx.mutate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  if (state.isPending) {
    return (
      <div className="min-h-screen bg-[var(--bg)] px-4 pt-16 text-center text-[var(--dim)]">
        <SafeAreaTopScrim backgroundColor="var(--bg)" />
        正在开台…
      </div>
    );
  }
  if (state.error || !data) {
    return (
      <div className="min-h-screen bg-[var(--bg)] px-4 pt-16 text-center">
        <SafeAreaTopScrim backgroundColor="var(--bg)" />
        <p className="text-[var(--text)]">晨间台没打开</p>
        <button type="button" onClick={() => state.refetch()}
          className="mt-4 rounded-full bg-[var(--accent)] px-5 py-2 text-[var(--on-accent)]">
          再试一次
        </button>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      <main className="mx-auto w-full max-w-3xl px-4 pb-16">
        <Header data={data} notice={notice} setNotice={setNotice} invalidate={invalidate}
          onRefreshWeather={() => refreshWeather.mutate()}
          weatherBusy={refreshWeather.isPending} />
        <WeatherSection data={data} onRefresh={() => refreshWeather.mutate()}
          busy={refreshWeather.isPending} />
        <FxSection data={data} onRefresh={() => refreshFx.mutate()}
          busy={refreshFx.isPending} invalidate={invalidate} setNotice={setNotice} />
        <ParcelSection data={data} invalidate={invalidate} setNotice={setNotice} />
        <StampSection data={data} invalidate={invalidate} setNotice={setNotice} />
        <p className="mt-10 text-center text-xs text-[var(--dim)]">
          天气来自 Open-Meteo · 汇率为欧洲央行参考价（Frankfurter）· 包裹状态为手动记录
        </p>
      </main>
    </div>
  );
}

/* ---------- 晨间单据头 + 今日晨章 ---------- */

function Header({ data, notice, setNotice, invalidate, onRefreshWeather, weatherBusy }: {
  data: State; notice: string; setNotice: (s: string) => void;
  invalidate: () => void; onRefreshWeather: () => void; weatherBusy: boolean;
}) {
  const today = localDate();
  const stamped = data.stamps.some((s) => s.date === today);
  const [justStamped, setJustStamped] = useState(false);
  const [cityOpen, setCityOpen] = useState(false);

  const stamp = useMutation({
    mutationFn: () => api.stampDay({ date: today, note: "" }),
    onSuccess: () => { setJustStamped(true); setNotice("晨章盖好了，今天也开张。"); },
    onError: () => setNotice("盖章失败，稍后再试"),
    onSettled: invalidate,
  });

  const w = data.weather;
  const kind = w ? weatherKind(w.current.code) : null;
  const pickupCount = data.parcels.filter((p) => p.status === "pickup").length;
  const arrivingToday = data.parcels.filter(
    (p) => p.status !== "signed" && p.expectedDate === today).length;
  const biggestMove = data.fx?.rates
    .filter((r) => r.changePct !== null)
    .sort((a, b) => Math.abs(b.changePct ?? 0) - Math.abs(a.changePct ?? 0))[0];

  const brief: string[] = [];
  if (w && kind) brief.push(`${data.settings.cityName}${kind.label} ${Math.round(w.current.temp)}°`);
  if (pickupCount > 0) brief.push(`${pickupCount} 件包裹待取`);
  else if (arrivingToday > 0) brief.push(`${arrivingToday} 件包裹预计今天到`);
  if (biggestMove && Math.abs(biggestMove.changePct ?? 0) >= 0.05) {
    brief.push(`${CURRENCY_INFO[biggestMove.code]?.name ?? biggestMove.code}${(biggestMove.changePct ?? 0) >= 0 ? "涨" : "跌"} ${Math.abs(biggestMove.changePct ?? 0).toFixed(2)}%`);
  }

  const d = new Date();
  return (
    <header className="pt-5">
      <div className="relative overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-5 pb-5 pt-4 shadow-sm">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-sm text-[var(--dim)]">
              {d.getFullYear()} 年 {d.getMonth() + 1} 月 {d.getDate()} 日 · {weekday(today)}
            </p>
            <button type="button" onClick={() => setCityOpen(true)}
              aria-label={`当前城市 ${data.settings.cityName}，点按更换城市`}
              className="mt-1 flex items-center gap-1 text-left">
              <MapPin size={16} className="text-[var(--accent)]" />
              <span className="font-display text-lg font-bold">{data.settings.cityName}</span>
              <span className="text-xs text-[var(--dim)]">{data.settings.cityAdmin} · 换城市</span>
            </button>
          </div>
          <button type="button" disabled={stamped || stamp.isPending}
            onClick={() => stamp.mutate()}
            aria-label={stamped ? "今日晨章已盖" : "盖今日晨章"}
            className={`flex h-[74px] w-[74px] shrink-0 rotate-[-10deg] flex-col items-center justify-center rounded-full border-[3px] text-center transition ${
              stamped
                ? `border-[var(--stamp)] text-[var(--stamp)] ${justStamped ? "stamp-in" : ""}`
                : "border-dashed border-[var(--dim)] text-[var(--dim)] active:scale-95"
            }`}>
            <Stamp size={20} />
            <span className="font-display text-xs font-bold leading-tight">
              {stamped ? "已开张" : "盖晨章"}
            </span>
            <span className="tnum text-[10px] leading-tight">{today.slice(5)}</span>
          </button>
        </div>

        <div className="mt-2 flex items-end gap-3">
          {w && kind ? (
            <>
              <span className="font-display tnum text-6xl font-bold leading-none">
                {Math.round(w.current.temp)}°
              </span>
              <div className="pb-1">
                <p className="flex items-center gap-1.5 font-medium">
                  <kind.Icon size={18} className="text-[var(--amber)]" />{kind.label}
                </p>
                <p className="tnum text-sm text-[var(--dim)]">
                  体感 {Math.round(w.current.feels)}°
                  {w.daily[0] ? ` · ${Math.round(w.daily[0].min)}° ~ ${Math.round(w.daily[0].max)}°` : ""}
                </p>
              </div>
            </>
          ) : (
            <div className="pb-1">
              <p className="font-display text-2xl font-bold">天气还没到台</p>
              <button type="button" onClick={onRefreshWeather} disabled={weatherBusy}
                className="mt-2 flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 py-1.5 text-sm text-[var(--on-accent)] disabled:opacity-60">
                <RefreshCw size={14} className={weatherBusy ? "animate-spin" : ""} />
                {weatherBusy ? "正在取天气…" : "取一下天气"}
              </button>
              {data.weatherError && (
                <p className="mt-2 text-xs text-[var(--stamp)]">上次没取上：{data.weatherError}</p>
              )}
            </div>
          )}
        </div>

        {brief.length > 0 && (
          <p className="mt-4 border-t border-dashed border-[var(--border)] pt-3 text-sm">
            <span className="mr-2 font-display font-bold text-[var(--accent)]">晨报</span>
            {brief.join(" · ")}
          </p>
        )}
        {notice && <p role="status" className="mt-2 text-sm text-[var(--stamp)]">{notice}</p>}
      </div>
      {cityOpen && (
        <CityPicker current={data.settings.cityName} onClose={() => setCityOpen(false)}
          invalidate={invalidate} setNotice={setNotice} onPicked={onRefreshWeather} />
      )}
    </header>
  );
}

function CityPicker({ current, onClose, invalidate, setNotice, onPicked }: {
  current: string; onClose: () => void; invalidate: () => void;
  setNotice: (s: string) => void; onPicked: () => void;
}) {
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const search = useMutation({
    mutationFn: (q: string) => api.searchCity({ query: q }),
    onError: () => setError("城市搜索失败，检查网络后再试"),
  });
  const save = useMutation({
    mutationFn: (c: { name: string; admin: string; latitude: number; longitude: number; timezone: string }) =>
      api.saveCity(c),
    onSuccess: (_r, c) => {
      setNotice(`已换到${c.name}，正在取天气…`);
      onClose();
      invalidate();
      setTimeout(onPicked, 350);
    },
    onError: () => setError("保存城市失败，稍后再试"),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!query.trim()) { setError("先输入城市名，比如「上海」或「Tokyo」"); return; }
    setError("");
    search.mutate(query.trim());
  };

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/45 sm:items-center"
      role="dialog" aria-label="更换城市" onClick={onClose}>
      <div className="rise-in max-h-[82vh] w-full max-w-md overflow-y-auto rounded-t-2xl bg-[var(--surface)] p-5 pb-safe sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h2 className="font-display text-lg font-bold">换个城市</h2>
          <button type="button" aria-label="关闭" onClick={onClose} className="p-1"><X size={20} /></button>
        </div>
        <p className="mt-1 text-sm text-[var(--dim)]">当前：{current}。支持中文与英文城市名。</p>
        <form onSubmit={submit} className="mt-3 flex gap-2">
          <input {...FIELDS.searchCity.query} aria-label="城市名" value={query}
            onChange={(e) => setQuery(e.target.value)} placeholder="如：深圳 / Osaka"
            className="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--surface2)] px-3 py-2" />
          <button type="submit" disabled={search.isPending}
            className="flex items-center gap-1 rounded-lg bg-[var(--accent)] px-4 py-2 text-[var(--on-accent)] disabled:opacity-60">
            <Search size={16} />{search.isPending ? "找着…" : "搜索"}
          </button>
        </form>
        {error && <p className="mt-2 text-sm text-[var(--stamp)]">{error}</p>}
        <ul className="mt-3 divide-y divide-[var(--border)]">
          {(search.data?.cities ?? []).map((c, i) => (
            <li key={`${c.name}-${c.latitude}-${i}`}>
              <button type="button" disabled={save.isPending} onClick={() => save.mutate(c)}
                className="flex w-full items-center justify-between py-3 text-left">
                <span className="font-medium">{c.name}</span>
                <span className="text-sm text-[var(--dim)]">{c.admin}</span>
              </button>
            </li>
          ))}
        </ul>
        {search.data && search.data.cities.length === 0 && (
          <p className="mt-3 text-sm text-[var(--dim)]">没找到这个城市，换个写法试试。</p>
        )}
      </div>
    </div>
  );
}

/* ---------- 天气 ---------- */

function WeatherSection({ data, onRefresh, busy }: {
  data: State; onRefresh: () => void; busy: boolean;
}) {
  const w = data.weather;
  const advice = useMemo(() => {
    if (!w) return [];
    const out: { text: string; Icon: typeof Sun }[] = [];
    const feels = w.current.feels;
    const wear = feels <= 0 ? "羽绒服 + 保暖层，手套围巾都带上"
      : feels <= 8 ? "厚外套或薄羽绒，里面穿暖一点"
      : feels <= 15 ? "外套或风衣，早晚偏凉"
      : feels <= 22 ? "薄长袖或衬衫，备一件外搭"
      : feels <= 28 ? "短袖即可，注意防晒"
      : "透气衣物，多喝水防暑";
    out.push({ text: wear, Icon: Sun });
    const todayPrecip = w.daily[0]?.precip ?? null;
    const rainy = [51, 53, 55, 61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 99].includes(w.current.code)
      || (todayPrecip !== null && todayPrecip >= 40);
    if (rainy) out.push({ text: "今天可能下雨，带把伞", Icon: Umbrella });
    if (w.current.wind >= 30) out.push({ text: `风不小（${Math.round(w.current.wind)} km/h），骑车注意`, Icon: Wind });
    if (w.current.humidity <= 30) out.push({ text: "空气干燥，记得补水", Icon: Droplets });
    if (w.current.humidity >= 85) out.push({ text: "湿度很高，衣物不易干", Icon: Droplets });
    return out;
  }, [w]);

  const weekMin = w ? Math.min(...w.daily.map((d) => d.min)) : 0;
  const weekMax = w ? Math.max(...w.daily.map((d) => d.max)) : 1;

  return (
    <section aria-label="天气" className="mt-6">
      <div className="flex items-center justify-between">
        <h2 className="font-display text-xl font-bold">气象台</h2>
        <button type="button" onClick={onRefresh} disabled={busy}
          aria-label="刷新天气"
          className="flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1 text-sm disabled:opacity-60">
          <RefreshCw size={14} className={busy ? "animate-spin" : ""} />
          {busy ? "更新中" : timeAgo(data.weatherFetchedAt)}
        </button>
      </div>
      {data.weatherError && w && (
        <p className="mt-1 text-xs text-[var(--stamp)]">刚才没刷上（{data.weatherError}），下面是上次的数据。</p>
      )}
      {!w ? (
        <div className="mt-3 rounded-[var(--radius)] border border-dashed border-[var(--border)] bg-[var(--surface)] p-5 text-sm text-[var(--dim)]">
          还没有{data.settings.cityName}的天气。点右上角刷新，或换个城市试试。
        </div>
      ) : (
        <div className="mt-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
          <div className="flex flex-wrap gap-2">
            {advice.map((a) => (
              <span key={a.text} className="flex items-center gap-1.5 rounded-full bg-[var(--surface2)] px-3 py-1.5 text-sm">
                <a.Icon size={15} className="text-[var(--accent)]" />{a.text}
              </span>
            ))}
          </div>
          <div className="tnum mt-4 grid grid-cols-4 gap-2 text-center text-sm">
            <div><p className="text-[var(--dim)]">湿度</p><p className="font-medium">{Math.round(w.current.humidity)}%</p></div>
            <div><p className="text-[var(--dim)]">风速</p><p className="font-medium">{Math.round(w.current.wind)} km/h</p></div>
            <div>
              <p className="flex items-center justify-center gap-1 text-[var(--dim)]"><Sunrise size={13} />日出</p>
              <p className="font-medium">{w.daily[0]?.sunrise.slice(11, 16) ?? "—"}</p>
            </div>
            <div>
              <p className="flex items-center justify-center gap-1 text-[var(--dim)]"><Sunset size={13} />日落</p>
              <p className="font-medium">{w.daily[0]?.sunset.slice(11, 16) ?? "—"}</p>
            </div>
          </div>

          <h3 className="mt-5 text-sm font-medium text-[var(--dim)]">接下来 12 小时</h3>
          <div className="mt-2 grid grid-cols-6 gap-1.5">
            {w.hourly.map((h) => {
              const k = weatherKind(h.code);
              return (
                <div key={h.time} className="rounded-lg bg-[var(--surface2)] px-1 py-2 text-center">
                  <p className="tnum text-[11px] text-[var(--dim)]">{h.time.slice(11, 13)}时</p>
                  <k.Icon size={16} className="mx-auto my-1 text-[var(--amber)]" aria-label={k.label} />
                  <p className="tnum text-sm font-medium">{Math.round(h.temp)}°</p>
                  <p className="tnum text-[11px] text-[var(--dim)]">
                    {h.precip !== null && h.precip > 0 ? `${Math.round(h.precip)}%` : " "}
                  </p>
                </div>
              );
            })}
          </div>

          <h3 className="mt-5 text-sm font-medium text-[var(--dim)]">未来 7 天</h3>
          <ul className="mt-1 divide-y divide-[var(--border)]">
            {w.daily.map((d, i) => {
              const k = weatherKind(d.code);
              const left = ((d.min - weekMin) / Math.max(1, weekMax - weekMin)) * 100;
              const width = Math.max(6, ((d.max - d.min) / Math.max(1, weekMax - weekMin)) * 100);
              return (
                <li key={d.date} className="flex items-center gap-2 py-2 text-sm">
                  <span className="w-16 shrink-0">{i === 0 ? "今天" : weekday(d.date)}
                    <span className="tnum ml-1 text-xs text-[var(--dim)]">{d.date.slice(5)}</span>
                  </span>
                  <k.Icon size={17} className="shrink-0 text-[var(--amber)]" aria-label={k.label} />
                  <span className="tnum w-10 shrink-0 text-right text-[var(--dim)]">
                    {d.precip !== null && d.precip > 0 ? `${Math.round(d.precip)}%` : ""}
                  </span>
                  <span className="tnum w-9 shrink-0 text-right">{Math.round(d.min)}°</span>
                  <span className="relative h-1.5 min-w-8 flex-1 rounded-full bg-[var(--surface2)]">
                    <span className="absolute h-full rounded-full bg-[var(--amber)]"
                      style={{ left: `${left}%`, width: `${width}%` }} />
                  </span>
                  <span className="tnum w-9 shrink-0 font-medium">{Math.round(d.max)}°</span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}

/* ---------- 汇率翻牌 ---------- */

function Sparkline({ series, up }: { series: { date: string; value: number }[]; up: boolean }) {
  if (series.length < 2) return null;
  const vals = series.map((p) => p.value);
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const range = max - min || 1;
  const points = series.map((p, i) =>
    `${(i / (series.length - 1)) * 100},${26 - ((p.value - min) / range) * 22}`).join(" ");
  return (
    <svg viewBox="0 0 100 28" className="h-7 w-full" aria-hidden="true" preserveAspectRatio="none">
      <polyline points={points} fill="none" strokeWidth="2"
        stroke={up ? "var(--stamp)" : "var(--accent)"} strokeLinejoin="round" />
    </svg>
  );
}

function FxCard({ rate, base }: { rate: FxRate; base: string }) {
  const [flipped, setFlipped] = useState(false);
  const [amount, setAmount] = useState("100");
  const info = CURRENCY_INFO[rate.code] ?? { name: rate.code, symbol: "" };
  const baseInfo = CURRENCY_INFO[base] ?? { name: base, symbol: "" };
  const up = (rate.changePct ?? 0) >= 0;
  const num = Number.parseFloat(amount);
  const converted = Number.isFinite(num) ? num * rate.displayRate : null;

  return (
    <div className={`flip h-44 ${flipped ? "flipped" : ""}`}>
      <div className="flip-inner">
        <button type="button" onClick={() => setFlipped(true)}
          aria-label={`${info.name}汇率，点按翻牌换算`}
          className="flip-face flex flex-col rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4 text-left shadow-sm">
          <span className="flex items-baseline justify-between">
            <span className="font-display text-lg font-bold">{info.name}</span>
            <span className="tnum text-xs text-[var(--dim)]">{rate.code} / {base}</span>
          </span>
          <span className="tnum mt-1 text-sm text-[var(--dim)]">1 {info.name} ≈</span>
          <span className="font-display tnum text-[26px] font-bold leading-tight">
            {fmtRate(rate.displayRate)}
            <span className="ml-1 text-base font-normal text-[var(--dim)]">{baseInfo.name}</span>
          </span>
          <span className="mt-auto w-full">
            <Sparkline series={rate.series} up={up} />
            <span className="mt-1 flex items-center justify-between text-xs">
              <span className={`tnum font-medium ${up ? "text-[var(--stamp)]" : "text-[var(--accent)]"}`}>
                {rate.changePct === null ? "—" : `${up ? "▲" : "▼"} ${Math.abs(rate.changePct).toFixed(2)}% 较前一交易日`}
              </span>
              <span className="flex items-center gap-1 text-[var(--dim)]">
                <ArrowLeftRight size={12} />翻牌换算
              </span>
            </span>
          </span>
        </button>
        <div className="flip-face flip-back flex flex-col rounded-[var(--radius)] border border-[var(--accent)] bg-[var(--surface2)] p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="font-display font-bold">{info.name} → {baseInfo.name}</span>
            <button type="button" onClick={() => setFlipped(false)} aria-label="翻回汇率面"
              className="flex items-center gap-1 text-xs text-[var(--dim)]">
              <ArrowLeftRight size={12} />翻回
            </button>
          </div>
          <label className="mt-3 text-xs text-[var(--dim)]" htmlFor={`amt-${rate.code}`}>
            金额（{info.name} {info.symbol}）
          </label>
          <input id={`amt-${rate.code}`} inputMode="decimal" value={amount}
            onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))}
            aria-label={`${info.name}金额`}
            className="tnum mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-lg" />
          <p className="tnum mt-3 text-lg font-bold">
            ≈ {converted === null ? "—" : converted.toLocaleString("zh-CN", { maximumFractionDigits: 2 })}
            <span className="ml-1 text-sm font-normal text-[var(--dim)]">{baseInfo.name}</span>
          </p>
          <p className="tnum mt-auto text-xs text-[var(--dim)]">
            按 1 {info.name} = {fmtRate(rate.displayRate)} {baseInfo.name} 估算，不含手续费
          </p>
        </div>
      </div>
    </div>
  );
}

function FxSection({ data, onRefresh, busy, invalidate, setNotice }: {
  data: State; onRefresh: () => void; busy: boolean;
  invalidate: () => void; setNotice: (s: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const base = data.settings.baseCurrency;
  const watched = data.settings.watched;

  const save = useMutation({
    mutationFn: (v: { base: string; watched: string[] }) =>
      api.saveCurrencies(v as { base: never; watched: never[] }),
    onSuccess: () => { invalidate(); setTimeout(onRefresh, 350); },
    onError: () => setNotice("货币设置没存上，稍后再试"),
  });

  const toggle = (code: string) => {
    const next = watched.includes(code)
      ? watched.filter((c) => c !== code)
      : [...watched, code].slice(0, 10);
    save.mutate({ base, watched: next });
  };

  return (
    <section aria-label="汇率" className="mt-8">
      <div className="flex items-center justify-between">
        <h2 className="font-display text-xl font-bold">汇率翻牌</h2>
        <div className="flex gap-2">
          <button type="button" onClick={() => setEditing((v) => !v)}
            aria-expanded={editing}
            className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1 text-sm">
            {editing ? "收起" : "选货币"}
          </button>
          <button type="button" onClick={onRefresh} disabled={busy || watched.length === 0}
            aria-label="刷新汇率"
            className="flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1 text-sm disabled:opacity-60">
            <RefreshCw size={14} className={busy ? "animate-spin" : ""} />
            {busy ? "更新中" : timeAgo(data.fxFetchedAt)}
          </button>
        </div>
      </div>
      <p className="mt-1 text-sm text-[var(--dim)]">
        基准：{CURRENCY_INFO[base]?.name ?? base}
        {data.fx ? ` · 参考价日期 ${data.fx.rateDate}` : ""}
        {" · "}点卡片翻牌换算
      </p>
      {data.fxError && data.fx && (
        <p className="mt-1 text-xs text-[var(--stamp)]">刚才没刷上（{data.fxError}），下面是上次的数据。</p>
      )}

      {editing && (
        <div className="rise-in mt-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
          <label className="text-sm font-medium" htmlFor="base-currency">基准货币</label>
          <select id="base-currency" value={base} disabled={save.isPending}
            onChange={(e) => save.mutate({ base: e.target.value, watched: watched.filter((c) => c !== e.target.value) })}
            className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface2)] px-3 py-2">
            {ALL_CURRENCIES.map((c) => (
              <option key={c} value={c}>{CURRENCY_INFO[c]?.name}（{c}）</option>
            ))}
          </select>
          <p className="mt-4 text-sm font-medium">关注货币（最多 10 个）</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {ALL_CURRENCIES.filter((c) => c !== base).map((c) => {
              const on = watched.includes(c);
              return (
                <button key={c} type="button" onClick={() => toggle(c)} disabled={save.isPending}
                  aria-pressed={on} aria-label={`${on ? "取消关注" : "关注"}${CURRENCY_INFO[c]?.name}`}
                  className={`rounded-full px-3 py-1.5 text-sm ${on
                    ? "bg-[var(--accent)] text-[var(--on-accent)]"
                    : "border border-[var(--border)] bg-[var(--surface2)]"}`}>
                  {CURRENCY_INFO[c]?.name} {c}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {watched.length === 0 ? (
        <div className="mt-3 rounded-[var(--radius)] border border-dashed border-[var(--border)] bg-[var(--surface)] p-5 text-sm text-[var(--dim)]">
          还没选关注货币。点「选货币」挑几个常用的，比如美元、日元。
        </div>
      ) : !data.fx ? (
        <div className="mt-3 rounded-[var(--radius)] border border-dashed border-[var(--border)] bg-[var(--surface)] p-5 text-sm text-[var(--dim)]">
          汇率还没到台{data.fxError ? `（${data.fxError}）` : ""}，点右上角刷新试试。
        </div>
      ) : (
        <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-3">
          {data.fx.rates.map((r) => <FxCard key={r.code} rate={r} base={data.fx?.base ?? base} />)}
        </div>
      )}
    </section>
  );
}

/* ---------- 包裹签收 ---------- */

type ParcelForm = {
  name: string; carrier: string; trackingNo: string; status: Status;
  expectedDate: string; pickup: string; note: string;
};
const EMPTY_FORM: ParcelForm = {
  name: "", carrier: "顺丰", trackingNo: "", status: "transit",
  expectedDate: "", pickup: "", note: "",
};

function ParcelSection({ data, invalidate, setNotice }: {
  data: State; invalidate: () => void; setNotice: (s: string) => void;
}) {
  const [filter, setFilter] = useState<"all" | "pickup" | "active" | "signed">("all");
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState<ParcelForm>(EMPTY_FORM);
  const [formError, setFormError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null);
  const [justSigned, setJustSigned] = useState<number | null>(null);
  const today = localDate();

  const save = useMutation({
    mutationFn: async () => {
      const payload = {
        name: form.name.trim(), carrier: form.carrier, trackingNo: form.trackingNo.trim(),
        status: form.status, expectedDate: form.expectedDate || null,
        pickup: form.pickup.trim(), note: form.note.trim(),
      };
      return editingId === null
        ? await api.addParcel(payload)
        : await api.updateParcel({ id: editingId, ...payload });
    },
    onSuccess: () => {
      setFormOpen(false); setEditingId(null); setForm(EMPTY_FORM);
      setNotice(editingId === null ? "包裹登记好了。" : "包裹已更新。");
    },
    onError: () => setFormError("没存上，检查一下再试"),
    onSettled: invalidate,
  });
  const setStatus = useMutation({
    mutationFn: (v: { id: number; status: Status }) =>
      api.setParcelStatus({ ...v, date: today }),
    onSuccess: (_r, v) => {
      if (v.status === "signed") { setJustSigned(v.id); setNotice("签收盖章完成。"); }
    },
    onError: () => setNotice("状态没改上，稍后再试"),
    onSettled: invalidate,
  });
  const remove = useMutation({
    mutationFn: (id: number) => api.deleteParcel({ id }),
    onSuccess: () => { setConfirmDelete(null); setNotice("包裹记录已删除。"); },
    onError: () => setNotice("删除失败，稍后再试"),
    onSettled: invalidate,
  });

  const parcels = [...data.parcels].sort((a, b) => {
    const rank = (p: Parcel) => (p.status === "signed" ? 2 : p.status === "pickup" ? 0 : 1);
    if (rank(a) !== rank(b)) return rank(a) - rank(b);
    return (a.expectedDate ?? "9999").localeCompare(b.expectedDate ?? "9999") || b.id - a.id;
  });
  const shown = parcels.filter((p) =>
    filter === "all" ? true
    : filter === "pickup" ? p.status === "pickup"
    : filter === "signed" ? p.status === "signed"
    : p.status !== "signed");
  const counts = {
    pickup: data.parcels.filter((p) => p.status === "pickup").length,
    active: data.parcels.filter((p) => p.status !== "signed").length,
    signed: data.parcels.filter((p) => p.status === "signed").length,
  };

  const openAdd = () => { setEditingId(null); setForm(EMPTY_FORM); setFormError(""); setFormOpen(true); };
  const openEdit = (p: Parcel) => {
    setEditingId(p.id);
    setForm({
      name: p.name, carrier: p.carrier || "其他", trackingNo: p.trackingNo,
      status: p.status, expectedDate: p.expectedDate ?? "", pickup: p.pickup, note: p.note,
    });
    setFormError(""); setFormOpen(true);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) { setFormError("给包裹起个名字，比如「新键盘」"); return; }
    save.mutate();
  };

  const tabs = [
    { key: "all" as const, label: `全部 ${data.parcels.length}` },
    { key: "pickup" as const, label: `待取件 ${counts.pickup}` },
    { key: "active" as const, label: `在途 ${counts.active}` },
    { key: "signed" as const, label: `已签收 ${counts.signed}` },
  ];

  return (
    <section aria-label="包裹" className="mt-8">
      <div className="flex items-center justify-between">
        <h2 className="font-display text-xl font-bold">包裹签收台</h2>
        <button type="button" onClick={openAdd}
          className="flex items-center gap-1 rounded-full bg-[var(--accent)] px-4 py-1.5 text-sm text-[var(--on-accent)]">
          <Plus size={15} />登记包裹
        </button>
      </div>
      <p className="mt-1 text-sm text-[var(--dim)]">状态自己推进，到了就盖章签收；取件码记在这里不用翻短信。</p>

      <div className="mt-3 flex flex-wrap gap-2" role="tablist" aria-label="包裹筛选">
        {tabs.map((t) => (
          <button key={t.key} type="button" role="tab" aria-selected={filter === t.key}
            onClick={() => setFilter(t.key)}
            className={`rounded-full px-3.5 py-1.5 text-sm ${filter === t.key
              ? "bg-[var(--accent)] text-[var(--on-accent)]"
              : "border border-[var(--border)] bg-[var(--surface)]"}`}>
            {t.label}
          </button>
        ))}
      </div>

      {data.parcels.length === 0 ? (
        <div className="mt-3 rounded-[var(--radius)] border border-dashed border-[var(--border)] bg-[var(--surface)] p-6 text-center">
          <Package size={28} className="mx-auto text-[var(--dim)]" />
          <p className="mt-2 text-sm text-[var(--dim)]">台面上还没有包裹。买了东西就登记一件，到了盖章签收。</p>
          <button type="button" onClick={openAdd}
            className="mt-3 rounded-full bg-[var(--accent)] px-5 py-2 text-sm text-[var(--on-accent)]">
            登记第一件
          </button>
        </div>
      ) : shown.length === 0 ? (
        <p className="mt-3 rounded-[var(--radius)] border border-dashed border-[var(--border)] bg-[var(--surface)] p-5 text-sm text-[var(--dim)]">
          这个分类下暂时没有包裹。
        </p>
      ) : (
        <ul className="mt-3 space-y-3">
          {shown.map((p) => {
            const overdue = p.status !== "signed" && p.expectedDate !== null && p.expectedDate < today;
            const next = STATUS_NEXT[p.status];
            return (
              <li key={p.id} className="relative overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
                {p.status === "signed" && (
                  <span className={`pointer-events-none absolute right-4 top-3 flex h-16 w-16 rotate-[-10deg] flex-col items-center justify-center rounded-full border-[3px] border-[var(--stamp)] text-[var(--stamp)] ${justSigned === p.id ? "stamp-in" : ""}`}>
                    <span className="font-display text-sm font-bold leading-tight">已签收</span>
                    <span className="tnum text-[10px]">{p.signedAt?.slice(5) ?? ""}</span>
                  </span>
                )}
                <div className="flex items-start gap-3 pr-16">
                  <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[var(--surface2)] text-[var(--accent)]">
                    {p.status === "signed" ? <PackageCheck size={20} /> : <Truck size={20} />}
                  </span>
                  <div className="min-w-0">
                    <p className="font-medium leading-snug">{p.name}</p>
                    <p className="tnum mt-0.5 text-sm text-[var(--dim)]">
                      {[p.carrier, p.trackingNo].filter(Boolean).join(" · ") || "未填快递信息"}
                    </p>
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
                  <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                    p.status === "pickup" ? "bg-[var(--stamp)] text-white"
                    : p.status === "signed" ? "bg-[var(--surface2)] text-[var(--dim)]"
                    : "bg-[var(--surface2)] text-[var(--accent)]"}`}>
                    {STATUS_LABEL[p.status]}
                  </span>
                  {p.expectedDate && p.status !== "signed" && (
                    <span className={overdue ? "font-medium text-[var(--stamp)]" : "text-[var(--dim)]"}>
                      预计 {fmtDay(p.expectedDate)}{overdue ? "（已逾期）" : p.expectedDate === today ? "（今天）" : ""}
                    </span>
                  )}
                  {p.pickup && (
                    <span className="tnum rounded bg-[var(--surface2)] px-2 py-0.5 font-medium">
                      取件：{p.pickup}
                    </span>
                  )}
                </div>
                {p.note && <p className="mt-2 text-sm text-[var(--dim)]">{p.note}</p>}

                <div className="mt-3 flex flex-wrap gap-2 border-t border-dashed border-[var(--border)] pt-3">
                  {next && (
                    <button type="button" disabled={setStatus.isPending}
                      onClick={() => setStatus.mutate({ id: p.id, status: next })}
                      aria-label={`把${p.name}推进到${STATUS_LABEL[next]}`}
                      className="rounded-full border border-[var(--border)] px-3.5 py-1.5 text-sm disabled:opacity-60">
                      推进到「{STATUS_LABEL[next]}」
                    </button>
                  )}
                  {p.status !== "signed" ? (
                    <button type="button" disabled={setStatus.isPending}
                      onClick={() => setStatus.mutate({ id: p.id, status: "signed" })}
                      aria-label={`签收${p.name}`}
                      className="flex items-center gap-1.5 rounded-full bg-[var(--stamp)] px-4 py-1.5 text-sm font-medium text-white disabled:opacity-60">
                      <Stamp size={15} />盖章签收
                    </button>
                  ) : (
                    <button type="button" disabled={setStatus.isPending}
                      onClick={() => setStatus.mutate({ id: p.id, status: "pickup" })}
                      aria-label={`撤销${p.name}的签收`}
                      className="rounded-full border border-[var(--border)] px-3.5 py-1.5 text-sm disabled:opacity-60">
                      撤销签收
                    </button>
                  )}
                  <button type="button" onClick={() => openEdit(p)} aria-label={`编辑${p.name}`}
                    className="flex items-center gap-1 rounded-full border border-[var(--border)] px-3 py-1.5 text-sm">
                    <Pencil size={14} />编辑
                  </button>
                  {confirmDelete === p.id ? (
                    <>
                      <button type="button" disabled={remove.isPending}
                        onClick={() => remove.mutate(p.id)}
                        aria-label={`确认删除${p.name}`}
                        className="rounded-full bg-[var(--stamp)] px-3.5 py-1.5 text-sm text-white disabled:opacity-60">
                        确认删除
                      </button>
                      <button type="button" onClick={() => setConfirmDelete(null)}
                        className="rounded-full border border-[var(--border)] px-3 py-1.5 text-sm">取消</button>
                    </>
                  ) : (
                    <button type="button" onClick={() => setConfirmDelete(p.id)}
                      aria-label={`删除${p.name}`}
                      className="flex items-center gap-1 rounded-full border border-[var(--border)] px-3 py-1.5 text-sm text-[var(--dim)]">
                      <Trash2 size={14} />删除
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {formOpen && (
        <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/45 sm:items-center"
          role="dialog" aria-label={editingId === null ? "登记包裹" : "编辑包裹"}
          onClick={() => setFormOpen(false)}>
          <form onSubmit={submit} onClick={(e) => e.stopPropagation()}
            className="rise-in max-h-[88vh] w-full max-w-md overflow-y-auto rounded-t-2xl bg-[var(--surface)] p-5 pb-safe sm:rounded-2xl">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold">{editingId === null ? "登记包裹" : "编辑包裹"}</h3>
              <button type="button" aria-label="关闭" onClick={() => setFormOpen(false)} className="p-1"><X size={20} /></button>
            </div>
            <div className="mt-4 space-y-3">
              <div>
                <label htmlFor="parcel-name" className="text-sm font-medium">包裹名称 *</label>
                <input id="parcel-name" {...FIELDS.addParcel.name} value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="如：新键盘 / 妈妈寄的腊肉"
                  className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface2)] px-3 py-2" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="parcel-carrier" className="text-sm font-medium">快递公司</label>
                  <select id="parcel-carrier" value={form.carrier}
                    onChange={(e) => setForm({ ...form, carrier: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface2)] px-3 py-2">
                    {CARRIERS.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
                <div>
                  <label htmlFor="parcel-status" className="text-sm font-medium">当前状态</label>
                  <select id="parcel-status" value={form.status}
                    onChange={(e) => setForm({ ...form, status: e.target.value as Status })}
                    className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface2)] px-3 py-2">
                    {(Object.keys(STATUS_LABEL) as Status[]).map((s) => (
                      <option key={s} value={s}>{STATUS_LABEL[s]}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label htmlFor="parcel-tracking" className="text-sm font-medium">运单号（可选）</label>
                <input id="parcel-tracking" {...FIELDS.addParcel.trackingNo} value={form.trackingNo}
                  onChange={(e) => setForm({ ...form, trackingNo: e.target.value })}
                  placeholder="粘贴运单号，方便对照"
                  className="tnum mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface2)] px-3 py-2" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="parcel-expected" className="text-sm font-medium">预计到达</label>
                  <input id="parcel-expected" type="date" value={form.expectedDate}
                    onChange={(e) => setForm({ ...form, expectedDate: e.target.value })}
                    className="tnum mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface2)] px-3 py-2" />
                </div>
                <div>
                  <label htmlFor="parcel-pickup" className="text-sm font-medium">取件码 / 位置</label>
                  <input id="parcel-pickup" {...FIELDS.addParcel.pickup} value={form.pickup}
                    onChange={(e) => setForm({ ...form, pickup: e.target.value })}
                    placeholder="如：3-2-1088"
                    className="tnum mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface2)] px-3 py-2" />
                </div>
              </div>
              <div>
                <label htmlFor="parcel-note" className="text-sm font-medium">备注（可选）</label>
                <input id="parcel-note" {...FIELDS.addParcel.note} value={form.note}
                  onChange={(e) => setForm({ ...form, note: e.target.value })}
                  placeholder="如：放前台 / 货到付款"
                  className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface2)] px-3 py-2" />
              </div>
            </div>
            {formError && <p className="mt-3 text-sm text-[var(--stamp)]">{formError}</p>}
            <button type="submit" disabled={save.isPending}
              className="mt-5 w-full rounded-full bg-[var(--accent)] py-3 font-medium text-[var(--on-accent)] disabled:opacity-60">
              {save.isPending ? "保存中…" : editingId === null ? "登记到台面" : "保存修改"}
            </button>
          </form>
        </div>
      )}
    </section>
  );
}

/* ---------- 晨章日历 ---------- */

function StampSection({ data, invalidate, setNotice }: {
  data: State; invalidate: () => void; setNotice: (s: string) => void;
}) {
  const today = localDate();
  const [monthOffset, setMonthOffset] = useState(0);
  const [note, setNote] = useState("");
  const stampMap = useMemo(
    () => new Map(data.stamps.map((s) => [s.date, s.note])), [data.stamps]);
  const todayStamped = stampMap.has(today);

  const streak = useMemo(() => {
    let count = 0;
    const cursor = new Date();
    if (!stampMap.has(localDate(cursor))) cursor.setDate(cursor.getDate() - 1);
    while (stampMap.has(localDate(cursor))) {
      count += 1;
      cursor.setDate(cursor.getDate() - 1);
    }
    return count;
  }, [stampMap]);

  const stamp = useMutation({
    mutationFn: () => api.stampDay({ date: today, note: note.trim() }),
    onSuccess: () => { setNote(""); setNotice(todayStamped ? "今日备注已更新。" : "晨章盖好了。"); },
    onError: () => setNotice("盖章失败，稍后再试"),
    onSettled: invalidate,
  });
  const remove = useMutation({
    mutationFn: () => api.removeStamp({ date: today }),
    onSuccess: () => setNotice("今日晨章已撤掉。"),
    onError: () => setNotice("撤章失败，稍后再试"),
    onSettled: invalidate,
  });

  const base = new Date();
  const view = new Date(base.getFullYear(), base.getMonth() + monthOffset, 1);
  const year = view.getFullYear();
  const month = view.getMonth();
  const firstDow = (new Date(year, month, 1).getDay() + 6) % 7;
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells: (string | null)[] = [
    ...Array.from({ length: firstDow }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) =>
      `${year}-${String(month + 1).padStart(2, "0")}-${String(i + 1).padStart(2, "0")}`),
  ];

  return (
    <section aria-label="晨章日历" className="mt-8">
      <h2 className="font-display text-xl font-bold">晨章日历</h2>
      <p className="mt-1 text-sm text-[var(--dim)]">
        每天早上盖一枚章，攒一本晨间册子。
        {data.stamps.length > 0 && ` 已盖 ${data.stamps.length} 枚${streak > 1 ? ` · 连盖 ${streak} 天` : ""}。`}
      </p>
      <div className="mt-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
        <div className="flex items-center justify-between">
          <button type="button" aria-label="上个月" onClick={() => setMonthOffset((v) => v - 1)}
            className="rounded-full border border-[var(--border)] p-1.5"><ChevronLeft size={17} /></button>
          <p className="font-display font-bold">{year} 年 {month + 1} 月</p>
          <button type="button" aria-label="下个月" onClick={() => setMonthOffset((v) => Math.min(0, v + 1))}
            disabled={monthOffset >= 0}
            className="rounded-full border border-[var(--border)] p-1.5 disabled:opacity-40">
            <ChevronRight size={17} />
          </button>
        </div>
        <div className="mt-3 grid grid-cols-7 gap-1 text-center text-xs text-[var(--dim)]">
          {["一", "二", "三", "四", "五", "六", "日"].map((d) => <span key={d} className="py-1">{d}</span>)}
        </div>
        <div className="grid grid-cols-7 gap-1">
          {cells.map((date, i) => {
            if (!date) return <span key={`empty-${i}`} />;
            const stamped = stampMap.has(date);
            const isToday = date === today;
            return (
              <span key={date} title={stampMap.get(date) || undefined}
                className={`tnum relative flex aspect-square items-center justify-center rounded-full text-sm ${
                  isToday ? "border-2 border-[var(--accent)] font-bold" : ""
                } ${stamped ? "font-bold text-[var(--stamp)]" : "text-[var(--dim)]"}`}>
                {stamped ? (
                  <span className="flex h-8 w-8 rotate-[-10deg] items-center justify-center rounded-full border-2 border-[var(--stamp)] font-display text-xs">
                    {Number(date.slice(8))}
                  </span>
                ) : Number(date.slice(8))}
              </span>
            );
          })}
        </div>

        <div className="mt-4 border-t border-dashed border-[var(--border)] pt-4">
          {todayStamped && stampMap.get(today) ? (
            <p className="mb-2 flex items-center gap-1.5 text-sm">
              <CalendarDays size={15} className="text-[var(--stamp)]" />
              今日备注：{stampMap.get(today)}
            </p>
          ) : null}
          <div className="flex gap-2">
            <input {...FIELDS.stampDay.note} aria-label="今日晨间备注" value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={todayStamped ? "改一句今日备注（可选）" : "一句今日备注（可选），如：早起跑步了"}
              className="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--surface2)] px-3 py-2" />
            <button type="button" disabled={stamp.isPending} onClick={() => stamp.mutate()}
              className="flex shrink-0 items-center gap-1.5 rounded-full bg-[var(--stamp)] px-4 py-2 font-medium text-white disabled:opacity-60">
              {todayStamped ? <Check size={15} /> : <Stamp size={15} />}
              {todayStamped ? "更新备注" : "盖今日章"}
            </button>
          </div>
          {todayStamped && (
            <button type="button" disabled={remove.isPending} onClick={() => remove.mutate()}
              className="mt-2 text-sm text-[var(--dim)] underline underline-offset-2 disabled:opacity-60">
              撤掉今日晨章
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
