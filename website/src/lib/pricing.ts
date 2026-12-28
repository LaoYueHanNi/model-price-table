export type Language = 'zh' | 'en';
export type Currency = 'RMB' | 'USD';
export const costFields = ['inputCostPerMillion', 'outputCostPerMillion', 'cacheReadCostPerMillion', 'cacheCreationCostPerMillion'] as const;
export type CostField = typeof costFields[number];
export type Costs = Record<CostField, number>;
export type ProviderKind = 'official' | 'gateway' | 'host' | 'subscription';
export type ProviderMeta = { label: string; kind?: ProviderKind; aliases?: string[]; url?: string };
export type PricingCalendar = { label?: string; timeZone?: string; offDays?: string[]; workDays?: string[] };
export type DailySlot = Costs & { label: string; windows: { startMinute: number; endMinute: number }[]; daysOfWeek?: number[]; calendar?: string };
export type PricingNode = Costs & { dailySlots?: DailySlot[] };
export type ContextTier = PricingNode & { threshold: number };
export type Container = PricingNode & { contextTiers?: ContextTier[] };
export type TimeRule = Container & { label: string; startTime: number; endTime: number };
export type PricingRoot = Container & { timeRules?: TimeRule[] };
export type ProviderPricing = PricingRoot & { providerId: string };
export type Model = PricingRoot & { modelId: string; family?: string; aliases?: string[]; aliasPatterns?: string[]; providerOnly?: boolean; providers?: ProviderPricing[] };
export type PricingTable = { version: number; updatedAt: number; currency: 'RMB'; usdExchangeRate?: number; families?: { id: string; label?: string }[]; calendars?: Record<string, PricingCalendar>; providers?: Record<string, ProviderMeta>; models: Model[] };
export type PricingResolution =
  | { status: 'matched'; model: Model; pricingSource: 'default' | 'provider'; providerId?: string; root: PricingRoot }
  | { status: 'provider-required'; model: Model; availableProviders: string[] }
  | { status: 'unmatched' };
export const TIME_ZONE = 'Asia/Shanghai';

export function activeContainer(source: PricingRoot, unixSeconds: number): Container {
  return (source.timeRules ?? []).find(rule => rule.startTime <= unixSeconds && unixSeconds <= rule.endTime) ?? source;
}

export function contextNodes(container: Container) {
  const tiers = [...(container.contextTiers ?? [])].sort((a, b) => a.threshold - b.threshold);
  const nodes: { minimum: number; maximum?: number; node: PricingNode }[] = [];
  if (!tiers.length || tiers[0].threshold > 0) nodes.push({ minimum: 0, maximum: tiers[0]?.threshold, node: container });
  tiers.forEach((tier, index) => nodes.push({ minimum: tier.threshold, maximum: tiers[index + 1]?.threshold, node: tier }));
  return nodes;
}

const clockFormatter = new Intl.DateTimeFormat('en-US', { timeZone: TIME_ZONE, hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23' });
const dateKeyFormatter = new Intl.DateTimeFormat('en-US', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });
const isoWeekdays: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
export function chinaClock(unixSeconds: number) {
  const parts = Object.fromEntries(clockFormatter.formatToParts(new Date(unixSeconds * 1000)).map(part => [part.type, part.value]));
  return { minute: Number(parts.hour) * 60 + Number(parts.minute), weekday: isoWeekdays[parts.weekday!]! };
}

export function chinaDateKey(unixSeconds: number): string {
  const parts = Object.fromEntries(dateKeyFormatter.formatToParts(new Date(unixSeconds * 1000)).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function slotMatches(slot: DailySlot, unixSeconds: number, calendars?: Record<string, PricingCalendar>) {
  const { minute, weekday } = chinaClock(unixSeconds);
  const calendar = slot.calendar ? calendars?.[slot.calendar] : undefined;
  let dayActive: boolean;
  if (calendar) {
    const dayKey = chinaDateKey(unixSeconds);
    if (calendar.offDays?.includes(dayKey)) return false;
    dayActive = calendar.workDays?.includes(dayKey) ? true : (slot.daysOfWeek ?? [1, 2, 3, 4, 5, 6, 7]).includes(weekday);
  } else {
    dayActive = (slot.daysOfWeek ?? [1, 2, 3, 4, 5, 6, 7]).includes(weekday);
  }
  return dayActive && slot.windows.some(window => window.startMinute <= minute && minute < window.endMinute);
}

export function resolvePrice(source: PricingRoot, unixSeconds: number, contextSize: number, calendars?: Record<string, PricingCalendar>): PricingNode {
  const container = activeContainer(source, unixSeconds);
  const selected = contextNodes(container).filter(node => node.minimum <= contextSize).at(-1)!.node;
  return (selected.dailySlots ?? []).find(slot => slotMatches(slot, unixSeconds, calendars)) ?? selected;
}

export function foldAscii(value: string) {
  return value.replace(/[A-Z]/g, letter => letter.toLowerCase());
}

export function normalizeProviderId(providers: Record<string, ProviderMeta> | undefined, rawProvider?: string): string | undefined {
  if (!providers || !rawProvider) return undefined;
  const target = foldAscii(rawProvider);
  for (const [id, meta] of Object.entries(providers)) {
    if (foldAscii(id) === target) return id;
    if ((meta.aliases ?? []).some(alias => foldAscii(alias) === target)) return id;
  }
  return undefined;
}

export function patternMatches(pattern: string, name: string) {
  const match = new RegExp(pattern, 'i').exec(name);
  return match?.index === 0 && match[0].length === name.length;
}

export function resolveModel(models: Model[], name: string): Model | undefined {
  const folded = foldAscii(name);
  const stages = [
    (model: Model) => foldAscii(model.modelId) === folded,
    (model: Model) => (model.aliases ?? []).some(alias => foldAscii(alias) === folded),
    (model: Model) => (model.aliasPatterns ?? []).some(pattern => patternMatches(pattern, name)),
  ];
  for (const stage of stages) {
    const hits = models.filter(stage);
    if (hits.length > 1) throw new Error('Ambiguous model name');
    if (hits.length === 1) return hits[0];
  }
}

export function resolvePricingRoute(
  table: Pick<PricingTable, 'models' | 'providers'>,
  rawModel: string,
  rawProvider?: string,
): PricingResolution {
  let canonicalProvider = normalizeProviderId(table.providers, rawProvider);
  let model = resolveModel(table.models, rawModel);
  if (!model && rawModel.includes('/')) {
    const segments = rawModel.split('/');
    if (segments.length > 1 && segments.every(seg => seg !== '')) {
      let rest: string | undefined;
      const firstProvider = normalizeProviderId(table.providers, segments[0]);
      if (firstProvider) {
        if (!canonicalProvider) canonicalProvider = firstProvider;
        rest = segments.slice(1).join('/');
      }
      if (rest) model = resolveModel(table.models, rest);
      if (!model) model = resolveModel(table.models, segments[segments.length - 1]!);
    }
  }
  if (!model) return { status: 'unmatched' };
  if (canonicalProvider) {
    const entry = (model.providers ?? []).find(item => item.providerId === canonicalProvider);
    if (entry) {
      return { status: 'matched', model, pricingSource: 'provider', providerId: canonicalProvider, root: entry };
    }
  }
  if (model.providerOnly) {
    return {
      status: 'provider-required',
      model,
      availableProviders: (model.providers ?? []).map(item => item.providerId),
    };
  }
  return { status: 'matched', model, pricingSource: 'default', root: model };
}

export function providerDisplayRoots(model: Model, unixSeconds: number): Array<{ providerId: string; entry: ProviderPricing; node: PricingNode; hasTiers: boolean; hasPeak: boolean }> {
  return (model.providers ?? []).map(entry => {
    const container = activeContainer(entry, unixSeconds);
    const bands = contextNodes(container);
    return {
      providerId: entry.providerId,
      entry,
      node: bands[0]!.node,
      hasTiers: bands.length > 1,
      hasPeak: bands.some(band => Boolean(band.node.dailySlots?.length)),
    };
  });
}

export function searchModels(models: Model[], query: string, providers?: Record<string, ProviderMeta>) {
  if (!query) return models;
  const route = resolvePricingRoute({ models, providers }, query);
  if (route.status === 'matched' || route.status === 'provider-required') return [route.model];
  const needle = foldAscii(query);
  return models.filter(model => {
    if ([model.modelId, ...(model.aliases ?? [])].some(name => foldAscii(name).includes(needle))) return true;
    return (model.providers ?? []).some(entry => {
      const meta = providers?.[entry.providerId];
      const names = [entry.providerId, meta?.label ?? '', ...(meta?.aliases ?? [])];
      return names.some(name => name !== '' && foldAscii(name).includes(needle));
    });
  });
}

export function priceText(value: number, currency: Currency, rate: number) {
  const price = currency === 'USD' ? value / rate : value;
  if (price === 0) return '0';
  // Preserve small nonzero amounts: formatting must never turn a paid rate into zero.
  return new Intl.NumberFormat('en-US', { maximumSignificantDigits: 8 }).format(price);
}

export function compactPriceText(value: number, currency: Currency, rate: number) {
  const price = currency === 'USD' ? value / rate : value;
  if (price === 0) return '0';
  const abs = Math.abs(price);
  if (abs >= 100) return new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(price);
  if (abs >= 1) return new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 }).format(price);
  if (abs >= 0.01) return new Intl.NumberFormat('en-US', { maximumFractionDigits: 4 }).format(price);
  return new Intl.NumberFormat('en-US', { maximumSignificantDigits: 3 }).format(price);
}

export function activePeakSlot(node: PricingNode, unixSeconds: number, calendars?: Record<string, PricingCalendar>) {
  return (node.dailySlots ?? []).find(slot => slotMatches(slot, unixSeconds, calendars));
}

export function peakText(node: PricingNode, field: CostField, currency: Currency, rate: number) {
  const values = (node.dailySlots ?? []).map(slot => slot[field]);
  if (!values.length) return undefined;
  const minimum = Math.min(...values);
  const maximum = Math.max(...values);
  return minimum === maximum ? priceText(minimum, currency, rate) : `${priceText(minimum, currency, rate)}–${priceText(maximum, currency, rate)}`;
}

export function compactPeakText(node: PricingNode, field: CostField, currency: Currency, rate: number) {
  const values = (node.dailySlots ?? []).map(slot => slot[field]);
  if (!values.length) return undefined;
  const minimum = Math.min(...values);
  const maximum = Math.max(...values);
  return minimum === maximum
    ? compactPriceText(minimum, currency, rate)
    : `${compactPriceText(minimum, currency, rate)}–${compactPriceText(maximum, currency, rate)}`;
}

export function minuteText(minute: number) {
  return `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
}

export function dateText(seconds: number, language: Language, withTime = true) {
  return new Intl.DateTimeFormat(language === 'zh' ? 'zh-CN' : 'en-GB', {
    timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
    ...(withTime ? { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' as const } : {}),
  }).format(new Date(seconds * 1000));
}

export function chinaTimeShort(seconds: number) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: TIME_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(new Date(seconds * 1000));
}
