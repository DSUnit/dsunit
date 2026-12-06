import React, { useState } from 'react';
import {
  EmptyChargerIllustration,
  IconCarbonLeaf,
  IconChargerGun,
  IconTreePine,
} from './BrandAssets';

/* -------------------------------------------------------------------------- */
/* 1. 场站态势 Hero 横幅（青花山水瓷白底纹 + 绿色双碳换算）                      */
/* -------------------------------------------------------------------------- */

export interface StationHeroBannerProps {
  stationName: string;
  stationCode?: string;
  onlineCount: number;
  totalCount: number;
  chargingCount: number;
  faultCount: number;
  /** 累计或当日充电电量 (kWh)，用于自动换算减碳与等效植树 */
  totalKwh: number;
  kwhLabel?: string;
}

export const StationHeroBanner: React.FC<StationHeroBannerProps> = ({
  stationName,
  stationCode,
  onlineCount,
  totalCount,
  chargingCount,
  faultCount,
  totalKwh,
  kwhLabel = '当日绿电折算',
}) => {
  const safeKwh = Number.isFinite(totalKwh) && totalKwh > 0 ? totalKwh : 0;
  const co2Kg = safeKwh * 0.58;
  const equivalentTrees = co2Kg > 0 ? Math.max(1, Math.round(co2Kg / 18)) : 0;
  const healthText = faultCount > 0 ? '存在设备告警' : totalCount > 0 ? '运行平稳健康' : '待接入充电设备';
  const healthDotColor = faultCount > 0 ? 'bg-[#C83737] text-[#C83737]' : totalCount > 0 ? 'bg-[#0F8A5F] text-[#0F8A5F]' : 'bg-[#2B5EA7] text-[#2B5EA7]';

  return (
    <div className="relative overflow-hidden rounded-2xl border border-[#DCE4F0] bg-white shadow-[0_2px_12px_rgba(22,58,112,0.05)]">
      {/* 右侧青花山水围龙瓷白底纹 */}
      <img
        src="/brand/hero-watermark.jpg"
        alt=""
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 h-full w-full object-cover object-right opacity-90"
      />
      {/* 左侧纯白柔光过渡，保证文字高可读 */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'linear-gradient(90deg, rgba(255,255,255,0.98) 0%, rgba(255,255,255,0.92) 52%, rgba(255,255,255,0.28) 100%)',
        }}
      />

      <div className="relative z-10 flex flex-col gap-5 p-6 lg:flex-row lg:items-center lg:justify-between">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="inline-flex items-center gap-2 rounded-full border border-[#DCE4F0] bg-[#F6F8FC] px-3 py-1 text-xs font-medium text-[#163A70]">
              <span className={`ds-status-pulse inline-block h-2 w-2 rounded-full ${healthDotColor}`} />
              {healthText}
            </span>
            {stationCode && (
              <span className="text-xs font-mono text-[#52637A]">{stationCode}</span>
            )}
          </div>
          <h2 className="text-xl font-semibold tracking-tight text-[#0F172A] sm:text-2xl">
            {stationName}
          </h2>
          <p className="text-sm text-[#52637A]">
            当前纳管 <span className="ds-tabular font-semibold text-[#163A70]">{totalCount}</span> 台充电设施，
            在线 <span className="ds-tabular font-semibold text-[#0F8A5F]">{onlineCount}</span> 台，
            充电中 <span className="ds-tabular font-semibold text-[#2B5EA7]">{chargingCount}</span> 台。
          </p>
        </div>

        {/* 右侧双碳成果展示组 */}
        <div className="grid grid-cols-2 gap-3 sm:min-w-[330px]">
          <div className="rounded-xl border border-[#DCE4F0] bg-white/90 px-4 py-3 backdrop-blur-sm">
            <div className="flex items-center gap-1.5 text-xs font-medium text-[#0F8A5F]">
              <IconCarbonLeaf size={15} />
              <span>{kwhLabel} · 减碳</span>
            </div>
            <div className="ds-tabular mt-1.5 text-xl font-semibold text-[#0F172A]">
              {co2Kg.toFixed(1)}
              <span className="ml-1 text-xs font-normal text-[#52637A]">kg CO₂</span>
            </div>
          </div>

          <div className="rounded-xl border border-[#DCE4F0] bg-white/90 px-4 py-3 backdrop-blur-sm">
            <div className="flex items-center gap-1.5 text-xs font-medium text-[#163A70]">
              <IconTreePine size={15} />
              <span>等效公益植树</span>
            </div>
            <div className="ds-tabular mt-1.5 text-xl font-semibold text-[#0F172A]">
              {equivalentTrees}
              <span className="ml-1 text-xs font-normal text-[#52637A]">棵</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 2. 「围龙同心弧」智能防跳闸仪表盘 (180° 半圆双环 SVG)                          */
/* -------------------------------------------------------------------------- */

export interface LoadGaugeCardProps {
  currentKw: number;
  limitKw: number;
  chargingCount: number;
  targetCurrentA: number;
  enabled: boolean;
  /** 右侧可嵌入原有场站功率上限表单控件 */
  children?: React.ReactNode;
}

export const LoadGaugeCard: React.FC<LoadGaugeCardProps> = ({
  currentKw,
  limitKw,
  chargingCount,
  targetCurrentA,
  enabled,
  children,
}) => {
  const safeLimit = limitKw > 0 ? limitKw : 35;
  const ratio = Math.min(1, Math.max(0, currentKw / safeLimit));
  const percent = Math.round(ratio * 100);
  const marginPercent = Math.max(0, 100 - percent);

  // 状态色分级：正常青花/翡翠、预警暖琥珀、过载釉里红
  let arcColor = '#163A70';
  let badgeClass = 'bg-emerald-50 text-[#0F8A5F] border-emerald-200';
  let statusLabel = '负荷充裕 · 防跳闸正常';
  if (ratio >= 0.9) {
    arcColor = '#C83737';
    badgeClass = 'bg-red-50 text-[#C83737] border-red-200';
    statusLabel = '接近上限 · 自动限流保护';
  } else if (ratio >= 0.7) {
    arcColor = '#C97A16';
    badgeClass = 'bg-amber-50 text-[#C97A16] border-amber-200';
    statusLabel = '中高负荷 · 动态调控中';
  } else if (ratio > 0) {
    arcColor = '#2B5EA7';
  }

  // SVG 半圆路径几何参数
  const radius = 84;
  const cx = 110;
  const cy = 104;
  const circumference = Math.PI * radius; // 半圆弧长
  const dashOffset = circumference * (1 - ratio);

  return (
    <div className="ds-porcelain-card p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EBF2FA] pb-4">
        <div>
          <h3 className="text-base font-semibold text-[#0F172A]">动态负载均衡 · 智能防跳闸</h3>
          <p className="mt-0.5 text-xs text-[#52637A]">
            实时监测变压器配电裕量，自动分配单桩最大电流，保障单位主电网零跳闸。
          </p>
        </div>
        <span className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium ${badgeClass}`}>
          <span className="h-1.5 w-1.5 rounded-full bg-current" />
          {enabled ? statusLabel : '自动限流已关闭'}
        </span>
      </div>

      <div className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-center">
        {/* 左侧：围龙同心弧半圆仪表盘 */}
        <div className="flex flex-col items-center lg:col-span-6">
          <div className="relative w-full max-w-[260px]">
            <svg viewBox="0 0 220 124" className="w-full overflow-visible" aria-label="场站实时负荷仪表盘">
              {/* 外层客家围龙装饰虚弧 */}
              <path
                d={`M ${cx - 98} ${cy} A 98 98 0 0 1 ${cx + 98} ${cy}`}
                fill="none"
                stroke="#DCE4F0"
                strokeWidth="1.5"
                strokeDasharray="3 4"
              />
              {/* 轨道底弧 */}
              <path
                d={`M ${cx - radius} ${cy} A ${radius} ${radius} 0 0 1 ${cx + radius} ${cy}`}
                fill="none"
                stroke="#EBF2FA"
                strokeWidth="14"
                strokeLinecap="round"
              />
              {/* 动态负荷进度弧 */}
              <path
                d={`M ${cx - radius} ${cy} A ${radius} ${radius} 0 0 1 ${cx + radius} ${cy}`}
                fill="none"
                stroke={arcColor}
                strokeWidth="14"
                strokeLinecap="round"
                strokeDasharray={circumference}
                strokeDashoffset={dashOffset}
                style={{ transition: 'stroke-dashoffset 600ms cubic-bezier(0.22, 1, 0.36, 1), stroke 300ms ease' }}
              />
              {/* 刻度标签 */}
              <text x="18" y="120" fontSize="10" fill="#64748B">0 kW</text>
              <text x="202" y="120" textAnchor="end" fontSize="10" fill="#64748B">
                {safeLimit.toFixed(0)} kW
              </text>
            </svg>

            {/* 仪表盘中心数据 */}
            <div className="absolute inset-x-0 bottom-3 flex flex-col items-center text-center">
              <div className="ds-tabular text-2xl font-bold text-[#0F172A]">
                {currentKw.toFixed(1)}
                <span className="ml-1 text-xs font-medium text-[#52637A]">/ {safeLimit.toFixed(1)} kW</span>
              </div>
              <div className="mt-0.5 text-xs text-[#52637A]">
                配电安全裕量 <span className="ds-tabular font-semibold text-[#0F8A5F]">{marginPercent}%</span>
              </div>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-center gap-3 text-xs text-[#52637A]">
            <span className="rounded-md bg-[#F6F8FC] px-2.5 py-1 border border-[#DCE4F0]">
              充电中 <strong className="ds-tabular text-[#163A70]">{chargingCount}</strong> 台
            </span>
            <span className="rounded-md bg-[#F6F8FC] px-2.5 py-1 border border-[#DCE4F0]">
              单桩目标限流 <strong className="ds-tabular text-[#163A70]">{targetCurrentA} A</strong>
            </span>
          </div>
        </div>

        {/* 右侧：接入原有的场站限流表单 */}
        <div className="lg:col-span-6 lg:border-l lg:border-[#EBF2FA] lg:pl-6">
          {children}
        </div>
      </div>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 3. 可视化充电桩车位矩阵 (Visual Bay Grid)                                     */
/* -------------------------------------------------------------------------- */

export interface ChargerBayItem {
  id: string;
  name?: string;
  online: boolean;
  status: string; // e.g. Available, Charging, Faulted, Offline
  powerKw?: number;
  maxPowerKw?: number;
  connectorCount?: number;
  provisioned?: boolean;
  charging?: boolean;
}

export interface ChargerBayGridProps {
  chargers: ChargerBayItem[];
  onUnlock?: (cpId: string) => void;
  onReset?: (cpId: string) => void;
  onRemoteStop?: (cpId: string) => void;
  onViewConfig?: (cpId: string) => void;
}

export const ChargerBayGrid: React.FC<ChargerBayGridProps> = ({
  chargers,
  onUnlock,
  onReset,
  onRemoteStop,
  onViewConfig,
}) => {
  if (!chargers.length) {
    return (
      <div className="flex flex-col items-center justify-center py-10 text-center">
        <EmptyChargerIllustration />
        <p className="mt-3 text-sm font-medium text-[#0F172A]">暂无纳管充电桩</p>
        <p className="mt-1 text-xs text-[#52637A]">
          等待现场 OCPP 设备首次连接后，车位态势将实时呈现。
        </p>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {chargers.map((cp) => {
        const lower = (cp.status || '').toLowerCase();
        const isFault = lower.includes('fault') || lower.includes('error');
        const isCharging = cp.online && (lower.includes('charg') || lower.includes('prepar'));
        const isAvailable = cp.online && !isFault && !isCharging;

        let badgeText = '离线';
        let badgeStyle = 'bg-slate-100 text-slate-600 border-slate-200';
        let dotStyle = 'bg-slate-400';
        let topBar = 'bg-slate-300';

        if (isFault) {
          badgeText = '故障告警';
          badgeStyle = 'bg-red-50 text-[#C83737] border-red-200';
          dotStyle = 'bg-[#C83737] text-[#C83737] ds-status-pulse';
          topBar = 'bg-[#C83737]';
        } else if (isCharging) {
          badgeText = '充电中';
          badgeStyle = 'bg-[#EBF2FA] text-[#163A70] border-[#BFDBFE]';
          dotStyle = 'bg-[#2B5EA7] text-[#2B5EA7] ds-status-pulse';
          topBar = 'bg-[#2B5EA7]';
        } else if (isAvailable) {
          badgeText = '空闲可用';
          badgeStyle = 'bg-emerald-50 text-[#0F8A5F] border-emerald-200';
          dotStyle = 'bg-[#0F8A5F]';
          topBar = 'bg-[#0F8A5F]';
        }

        const power = cp.powerKw ?? 0;
        const maxPower = cp.maxPowerKw && cp.maxPowerKw > 0 ? cp.maxPowerKw : 7;
        const powerRatio = Math.min(100, Math.round((power / maxPower) * 100));

        return (
          <div
            key={cp.id}
            className="relative overflow-hidden rounded-xl border border-[#DCE4F0] bg-white p-4 transition-shadow hover:shadow-md"
          >
            <div className={`absolute inset-x-0 top-0 h-1 ${topBar}`} />

            <div className="flex items-start justify-between gap-2 pt-1">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#F6F8FC] text-[#163A70] border border-[#EBF2FA]">
                  <IconChargerGun size={18} />
                </div>
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold text-[#0F172A]">{cp.name || cp.id}</div>
                  <div className="truncate font-mono text-[11px] text-[#52637A]">{cp.id}</div>
                </div>
              </div>
              <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${badgeStyle}`}>
                <span className={`inline-block h-1.5 w-1.5 rounded-full ${dotStyle}`} />
                {badgeText}
              </span>
            </div>

            {/* 实时功率迷你能量条 */}
            <div className="mt-4 space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-[#52637A]">实时输出功率</span>
                <span className="ds-tabular font-semibold text-[#0F172A]">
                  {power.toFixed(1)} <span className="font-normal text-[#52637A]">/ {maxPower} kW</span>
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#EBF2FA]">
                <div
                  className={`h-full rounded-full transition-all duration-500 ${isFault ? 'bg-[#C83737]' : 'bg-[#2B5EA7]'}`}
                  style={{ width: `${powerRatio}%` }}
                />
              </div>
            </div>

            {/* 底部快捷操作 */}
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#F1F5F9] pt-3 text-xs">
              <span className="text-[#52637A]">接口数：{cp.connectorCount ?? 1} 枪</span>
              <div className="flex flex-wrap gap-2">
                {onUnlock && (
                  <button
                    type="button"
                    onClick={() => onUnlock(cp.id)}
                    className="rounded-md border border-[#DCE4F0] px-2.5 py-1 text-xs font-medium text-[#163A70] hover:bg-[#EBF2FA]"
                  >
                    远程解锁
                  </button>
                )}
                {onReset && (
                  <button
                    type="button"
                    onClick={() => onReset(cp.id)}
                    className="rounded-md border border-[#DCE4F0] px-2.5 py-1 text-xs font-medium text-[#163A70] hover:bg-[#EBF2FA]"
                  >
                    远程重启
                  </button>
                )}
                {cp.charging && onRemoteStop && (
                  <button
                    type="button"
                    onClick={() => onRemoteStop(cp.id)}
                    className="rounded-md border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-100"
                  >
                    强制停止 / 强结退差
                  </button>
                )}
                {cp.provisioned && onViewConfig && (
                  <button
                    type="button"
                    onClick={() => onViewConfig(cp.id)}
                    className="rounded-md border border-[#DCE4F0] px-2.5 py-1 text-xs font-medium text-[#163A70] hover:bg-[#EBF2FA]"
                  >
                    查看配置 / 桩贴
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 4. 24小时（48时段）峰平谷电价阶梯面积图                                       */
/* -------------------------------------------------------------------------- */

export interface TariffStepChartProps {
  /** 长度为 48 的半小时总单价数组（元/kWh）；不传则展示梅州典型峰平谷示意曲线 */
  prices48?: number[];
  title?: string;
}

const DEFAULT_MEIZHOU_48: number[] = Array.from({ length: 48 }, (_, idx) => {
  const hour = idx / 2;
  if (hour < 8) return 0.58; // 低谷
  if ((hour >= 10 && hour < 12) || (hour >= 14 && hour < 19)) return 1.38; // 高峰
  return 0.98; // 平段
});

export const TariffStepChart: React.FC<TariffStepChartProps> = ({
  prices48,
  title = '24 小时分时电价策略（48 时段）',
}) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const data = prices48 && prices48.length === 48 ? prices48 : DEFAULT_MEIZHOU_48;
  const isFallback = !(prices48 && prices48.length === 48);

  const minVal = Math.min(...data);
  const maxVal = Math.max(...data);
  const yMax = Math.max(1.6, Math.ceil((maxVal + 0.2) * 5) / 5);

  const width = 460;
  const height = 160;
  const padLeft = 36;
  const padRight = 10;
  const padTop = 14;
  const padBottom = 26;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;
  const barW = plotW / 48;

  const getTierColor = (price: number) => {
    if (maxVal === minVal) return '#2B5EA7';
    const norm = (price - minVal) / (maxVal - minVal);
    if (norm >= 0.66) return '#163A70'; // 高峰深钴蓝
    if (norm >= 0.33) return '#2B5EA7'; // 平段釉下靛蓝
    return '#7EA6D8'; // 低谷天青蓝
  };

  const formatSlot = (idx: number) => {
    const h1 = String(Math.floor(idx / 2)).padStart(2, '0');
    const m1 = idx % 2 === 0 ? '00' : '30';
    const next = idx + 1;
    const h2 = String(Math.floor(next / 2)).padStart(2, '0');
    const m2 = next % 2 === 0 ? '00' : '30';
    return `${h1}:${m1}-${h2}:${m2}`;
  };

  return (
    <div className="ds-porcelain-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-[#0F172A]">{title}</h3>
          <p className="mt-0.5 text-xs text-[#52637A]">
            {hoverIdx !== null
              ? `时段 ${formatSlot(hoverIdx)}：¥${data[hoverIdx].toFixed(2)} / kWh`
              : isFallback
                ? '梅州峰平谷默认参考曲线（悬停查看各半小时单价）'
                : '当前场站生效的 48 时段电价阶梯（悬停查看明细）'}
          </p>
        </div>
        <div className="flex items-center gap-3 text-[11px] text-[#52637A]">
          <span className="flex items-center gap-1"><i className="inline-block h-2.5 w-2.5 rounded-sm bg-[#163A70]" />高峰</span>
          <span className="flex items-center gap-1"><i className="inline-block h-2.5 w-2.5 rounded-sm bg-[#2B5EA7]" />平段</span>
          <span className="flex items-center gap-1"><i className="inline-block h-2.5 w-2.5 rounded-sm bg-[#7EA6D8]" />低谷</span>
        </div>
      </div>

      <div className="mt-3">
        <svg viewBox={`0 0 ${width} ${height}`} className="w-full" onMouseLeave={() => setHoverIdx(null)}>
          {/* Y 轴参考线 */}
          {[0, 0.5, 1].map((t) => {
            const y = padTop + plotH * (1 - t);
            const val = (yMax * t).toFixed(2);
            return (
              <g key={t}>
                <line x1={padLeft} y1={y} x2={width - padRight} y2={y} stroke="#EBF2FA" strokeWidth="1" />
                <text x={padLeft - 6} y={y + 3} textAnchor="end" fontSize="9.5" fill="#64748B" className="ds-tabular">
                  {val}
                </text>
              </g>
            );
          })}

          {/* 48 时段阶梯柱 */}
          {data.map((price, idx) => {
            const h = Math.max(2, (price / yMax) * plotH);
            const x = padLeft + idx * barW;
            const y = padTop + plotH - h;
            const active = hoverIdx === idx;
            return (
              <rect
                key={idx}
                x={x + 0.5}
                y={y}
                width={Math.max(2, barW - 1)}
                height={h}
                rx="1"
                fill={getTierColor(price)}
                opacity={hoverIdx === null || active ? 0.92 : 0.45}
                onMouseEnter={() => setHoverIdx(idx)}
                style={{ cursor: 'pointer', transition: 'opacity 150ms ease' }}
              />
            );
          })}

          {/* X 轴时间刻度 */}
          {[0, 6, 12, 18, 24].map((hr) => {
            const x = padLeft + (hr / 24) * plotW;
            return (
              <text key={hr} x={x} y={height - 6} textAnchor="middle" fontSize="9.5" fill="#64748B" className="ds-tabular">
                {String(hr).padStart(2, '0')}:00
              </text>
            );
          })}
        </svg>
      </div>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 5. B2C / B2B 营收构成青花环形图 (Donut Chart)                                */
/* -------------------------------------------------------------------------- */

export interface RevenueSlice {
  label: string;
  value: number;
  color: string;
}

export interface RevenueDonutChartProps {
  title?: string;
  subtitle?: string;
  slices: RevenueSlice[];
}

export const RevenueDonutChart: React.FC<RevenueDonutChartProps> = ({
  title = '营收与分账构成',
  subtitle = '按当前周期结算口径汇总',
  slices,
}) => {
  const validSlices = slices.filter((s) => Number.isFinite(s.value) && s.value > 0);
  const total = validSlices.reduce((acc, s) => acc + s.value, 0);

  const radius = 52;
  const strokeWidth = 16;
  const circumference = 2 * Math.PI * radius;
  let cumulative = 0;

  return (
    <div className="ds-porcelain-card p-5">
      <div>
        <h3 className="text-sm font-semibold text-[#0F172A]">{title}</h3>
        <p className="mt-0.5 text-xs text-[#52637A]">{subtitle}</p>
      </div>

      <div className="mt-4 flex flex-col items-center gap-5 sm:flex-row sm:items-center">
        <div className="relative h-[136px] w-[136px] shrink-0">
          <svg viewBox="0 0 140 140" className="h-full w-full -rotate-90">
            <circle cx="70" cy="70" r={radius} fill="none" stroke="#EBF2FA" strokeWidth={strokeWidth} />
            {total > 0 &&
              validSlices.map((slice) => {
                const fraction = slice.value / total;
                const segLen = fraction * circumference;
                const dashOffset = -cumulative * circumference;
                cumulative += fraction;
                return (
                  <circle
                    key={slice.label}
                    cx="70"
                    cy="70"
                    r={radius}
                    fill="none"
                    stroke={slice.color}
                    strokeWidth={strokeWidth}
                    strokeDasharray={`${segLen} ${circumference}`}
                    strokeDashoffset={dashOffset}
                    style={{ transition: 'stroke-dasharray 500ms ease' }}
                  />
                );
              })}
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
            <span className="text-[10px] text-[#52637A]">汇总金额</span>
            <span className="ds-tabular text-sm font-bold text-[#0F172A]">¥{total.toFixed(2)}</span>
          </div>
        </div>

        <div className="w-full flex-1 space-y-2.5">
          {slices.map((slice) => {
            const pct = total > 0 ? Math.round((Math.max(0, slice.value) / total) * 100) : 0;
            return (
              <div key={slice.label} className="flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ backgroundColor: slice.color }} />
                  <span className="truncate text-[#334155]">{slice.label}</span>
                </div>
                <div className="ds-tabular shrink-0 text-right">
                  <span className="font-semibold text-[#0F172A]">¥{Math.max(0, slice.value).toFixed(2)}</span>
                  <span className="ml-2 inline-block w-8 text-[#64748B]">{pct}%</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
