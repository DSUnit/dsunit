import React from 'react';
import { DSUnitMark } from './BrandAssets';

/**
 * 登录页左侧 55% 青花代尔夫特艺术视觉面板
 * 直接引用 /brand/login-art.jpg，叠加渐变遮罩确保高对比度文字排版
 */
export const LoginVisualPanel: React.FC = () => {
  return (
    <section className="relative hidden lg:flex lg:w-[55%] flex-col justify-between overflow-hidden bg-[#102A54] text-white p-10 xl:p-14 select-none">
      {/* 艺术背景图：青花瓷 × 代尔夫特蓝 × 客家围龙 × 东山远山 */}
      <img
        src="/brand/login-art.jpg"
        alt=""
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 h-full w-full object-cover object-right opacity-95"
      />
      {/* 左侧克制深青花渐变遮罩，保证文字区域极高可读性 */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'linear-gradient(115deg, rgba(16,42,84,0.92) 0%, rgba(16,42,84,0.72) 48%, rgba(22,58,112,0.22) 100%)',
        }}
      />

      {/* 顶部品牌区 */}
      <div className="relative z-10 flex items-center gap-3.5">
        <DSUnitMark size={42} variant="porcelain" />
        <div>
          <div className="text-lg font-semibold tracking-wide text-white">DSUnit 东山优能</div>
          <div className="text-xs tracking-wider text-blue-200/85">MEIZHOU SMART CHARGING PLATFORM</div>
        </div>
      </div>

      {/* 中部核心主张 */}
      <div className="relative z-10 max-w-lg space-y-6 my-auto">
        <div className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/10 px-3.5 py-1 text-xs font-medium text-blue-100 backdrop-blur-sm">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
          梅州政企与工商业智慧充电运营中枢
        </div>

        <h1 className="text-3xl xl:text-4xl font-semibold leading-tight tracking-tight text-white">
          安全稳健的场站能源调度，
          <span className="block mt-1.5 text-blue-200">让每一度绿电清晰可算</span>
        </h1>

        <p className="text-sm leading-relaxed text-blue-100/85">
          深度融合 OCPP 1.6J 工业协议、配电动态防跳闸算法与政企多租户分账体系，为机关单位、工业园区与商业综合体提供可信赖的一站式充电运营底座。
        </p>

        {/* 三大政企汇报核心价值标签 */}
        <div className="grid grid-cols-3 gap-3 pt-2">
          <div className="rounded-xl border border-white/15 bg-white/[0.07] p-3.5 backdrop-blur-sm">
            <div className="text-xs font-medium text-blue-200">智能防跳闸</div>
            <div className="mt-1 text-sm font-semibold text-white">动态负载均衡</div>
          </div>
          <div className="rounded-xl border border-white/15 bg-white/[0.07] p-3.5 backdrop-blur-sm">
            <div className="text-xs font-medium text-blue-200">分时精算</div>
            <div className="mt-1 text-sm font-semibold text-white">48 时段费率</div>
          </div>
          <div className="rounded-xl border border-white/15 bg-white/[0.07] p-3.5 backdrop-blur-sm">
            <div className="text-xs font-medium text-blue-200">绿色双碳</div>
            <div className="mt-1 text-sm font-semibold text-white">透明分账溯源</div>
          </div>
        </div>
      </div>

      {/* 底部文化落款 */}
      <div className="relative z-10 flex items-center justify-between border-t border-white/15 pt-5 text-xs text-blue-200/75">
        <span>梅州东山 · 智慧能源基础设施</span>
        <span>OCPP 1.6J · 多租户隔离 · 高可靠落库</span>
      </div>
    </section>
  );
};
