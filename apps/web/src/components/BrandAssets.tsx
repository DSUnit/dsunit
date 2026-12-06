import React from 'react';

export interface IconProps {
  className?: string;
  size?: number;
}

export interface BrandMarkProps {
  size?: number;
  variant?: 'cobalt' | 'porcelain';
  className?: string;
}

/**
 * DSUnit 品牌印章徽标：青花圆角印章 + 客家围龙双层同心弧 + 极简能量闪电核
 */
export const DSUnitMark: React.FC<BrandMarkProps> = ({
  size = 38,
  variant = 'cobalt',
  className = '',
}) => {
  const isCobalt = variant === 'cobalt';
  const bg = isCobalt ? '#163A70' : '#FFFFFF';
  const strokeMain = isCobalt ? '#FFFFFF' : '#163A70';
  const strokeAccent = isCobalt ? '#93C5FD' : '#2B5EA7';
  const border = isCobalt ? '#2B5EA7' : '#DCE4F0';

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 44 44"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-label="DSUnit 品牌徽标"
    >
      <rect x="1" y="1" width="42" height="42" rx="11" fill={bg} stroke={border} strokeWidth="1.5" />
      {/* 外层客家围龙同心弧 */}
      <path
        d="M9.5 28.5C9.5 21.596 15.096 16 22 16C28.904 16 34.5 21.596 34.5 28.5"
        stroke={strokeAccent}
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeOpacity="0.85"
      />
      {/* 内层客家围龙同心弧 */}
      <path
        d="M13.5 29.5C13.5 24.806 17.306 21 22 21C26.694 21 30.5 24.806 30.5 29.5"
        stroke={strokeMain}
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeOpacity="0.65"
      />
      {/* 东山远山底线 */}
      <path
        d="M9 32.5C13.5 30.5 17 33.5 22 31.8C27 30.1 30.5 33.2 35 31.5"
        stroke={strokeAccent}
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeOpacity="0.7"
      />
      {/* 极简能量闪电核 */}
      <path
        d="M23.4 9.5L17.8 18.8H22.2L20.6 26.8L26.4 17.2H22L23.4 9.5Z"
        fill={strokeMain}
      />
    </svg>
  );
};

/** 1. 总览与设备监控：圆弧仪表盘 + 能量指针 */
export const IconOverview: React.FC<IconProps> = ({ className = '', size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" className={className} aria-hidden="true">
    <path
      d="M3.2 14.5A7.5 7.5 0 1 1 16.8 14.5"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
    />
    <path
      d="M6.2 14.5A4.2 4.2 0 0 1 13.8 14.5"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeLinecap="round"
      strokeOpacity="0.45"
    />
    <path d="M10 12.2L13.4 7.8" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
    <circle cx="10" cy="12.5" r="1.6" fill="currentColor" />
  </svg>
);

/** 2. 订单与计费分账：精致账单卡片 + 阶梯折线 */
export const IconBilling: React.FC<IconProps> = ({ className = '', size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" className={className} aria-hidden="true">
    <rect x="2.75" y="3.5" width="14.5" height="13" rx="2.5" stroke="currentColor" strokeWidth="1.65" />
    <path d="M5.75 12.5L8.25 10L10.5 11.5L14.25 7.25" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M12.25 7.25H14.25V9.25" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

/** 3. RFID 卡片与账本：芯片 + 无线感应波纹 */
export const IconRfid: React.FC<IconProps> = ({ className = '', size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" className={className} aria-hidden="true">
    <rect x="2.5" y="4.25" width="15" height="11.5" rx="2.25" stroke="currentColor" strokeWidth="1.65" />
    <rect x="5.25" y="8" width="3.5" height="3" rx="0.6" stroke="currentColor" strokeWidth="1.4" />
    <path d="M11.6 8.3C12.3 9 12.3 11 11.6 11.7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    <path d="M13.7 7C15 8.5 15 11.5 13.7 13" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
  </svg>
);

/** 4. 服务工单管理：工单夹板 + 运维节点 */
export const IconWorkOrder: React.FC<IconProps> = ({ className = '', size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" className={className} aria-hidden="true">
    <path
      d="M7.25 3.75H5.5A1.75 1.75 0 0 0 3.75 5.5V15.5A1.75 1.75 0 0 0 5.5 17.25H14.5A1.75 1.75 0 0 0 16.25 15.5V5.5A1.75 1.75 0 0 0 14.5 3.75H12.75"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
    />
    <rect x="7.25" y="2.25" width="5.5" height="3" rx="1" stroke="currentColor" strokeWidth="1.5" />
    <path d="M7 9.75L9 11.75L13.25 7.75" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M7 14.25H13" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeOpacity="0.6" />
  </svg>
);

/** 5. 桩企测评审核：认证盾牌 + 协议校验对勾 */
export const IconLabAudit: React.FC<IconProps> = ({ className = '', size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" className={className} aria-hidden="true">
    <path
      d="M10 2.5L16.25 5V9.75C16.25 13.65 13.6 16.65 10 17.75C6.4 16.65 3.75 13.65 3.75 9.75V5L10 2.5Z"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinejoin="round"
    />
    <path d="M7.25 10.25L9.15 12.15L13 8.15" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

/** 双碳绿叶图标 */
export const IconCarbonLeaf: React.FC<IconProps> = ({ className = '', size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" className={className} aria-hidden="true">
    <path
      d="M16.25 3.75C9.5 3.75 4.75 7.25 4.25 14.25C4.25 14.25 8.5 16.5 13 13.25C16 11 16.5 7 16.25 3.75Z"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinejoin="round"
    />
    <path d="M4 16L11.5 8.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
  </svg>
);

/** 等效植树图标 */
export const IconTreePine: React.FC<IconProps> = ({ className = '', size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" className={className} aria-hidden="true">
    <path d="M10 2.75L5.25 9.25H8L4.5 14H15.5L12 9.25H14.75L10 2.75Z" stroke="currentColor" strokeWidth="1.55" strokeLinejoin="round" />
    <path d="M10 14V17.25" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" />
  </svg>
);

/** 充电枪图标 */
export const IconChargerGun: React.FC<IconProps> = ({ className = '', size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" className={className} aria-hidden="true">
    <rect x="3.25" y="3" width="8.5" height="14" rx="1.75" stroke="currentColor" strokeWidth="1.6" />
    <path d="M5.75 6.25H9.25" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    <path d="M7.75 9.25L6.5 11.75H8.5L7.25 14.25" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M11.75 7H13.5A1.5 1.5 0 0 1 15 8.5V13A1.5 1.5 0 0 0 16.5 14.5V14.5A1.25 1.25 0 0 0 17.75 13.25V7.5L15.75 5.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

/** 视图切换：图形网格图标 */
export const IconGridView: React.FC<IconProps> = ({ className = '', size = 15 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
    <rect x="2" y="2" width="5" height="5" rx="1.2" stroke="currentColor" strokeWidth="1.4" />
    <rect x="9" y="2" width="5" height="5" rx="1.2" stroke="currentColor" strokeWidth="1.4" />
    <rect x="2" y="9" width="5" height="5" rx="1.2" stroke="currentColor" strokeWidth="1.4" />
    <rect x="9" y="9" width="5" height="5" rx="1.2" stroke="currentColor" strokeWidth="1.4" />
  </svg>
);

/** 视图切换：列表图标 */
export const IconTableView: React.FC<IconProps> = ({ className = '', size = 15 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
    <path d="M2.5 4H13.5M2.5 8H13.5M2.5 12H13.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
  </svg>
);

/** 青花线条空态插画：暂无纳管设备时使用 */
export const EmptyChargerIllustration: React.FC<{ className?: string }> = ({ className = '' }) => (
  <svg
    width="156"
    height="96"
    viewBox="0 0 156 96"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    {/* 背景淡青花围龙同心弧 */}
    <path d="M28 76C28 48.386 50.386 26 78 26C105.614 26 128 48.386 128 76" stroke="#DCE4F0" strokeWidth="1.2" strokeDasharray="3 3" />
    <path d="M42 76C42 56.118 58.118 40 78 40C97.882 40 114 56.118 114 76" stroke="#EBF2FA" strokeWidth="2" />
    {/* 地面线条 */}
    <path d="M20 78H136" stroke="#CBD5E1" strokeWidth="1.2" strokeLinecap="round" />
    {/* 极简充电桩主体 */}
    <rect x="61" y="24" width="32" height="54" rx="5" fill="#FFFFFF" stroke="#163A70" strokeWidth="1.6" />
    <rect x="67" y="32" width="20" height="12" rx="2.5" fill="#EBF2FA" stroke="#2B5EA7" strokeWidth="1.2" />
    {/* 闪电图标 */}
    <path d="M78 50L73.8 57H77.2L76 63.5L80.5 56H77.2L78 50Z" fill="#2B5EA7" />
    {/* 充电枪线 */}
    <path d="M93 42H99C102 42 104 44 104 47V64C104 67.3 106.7 70 110 70C113.3 70 116 67.3 116 64V48L111 43" stroke="#163A70" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    <circle cx="111" cy="43" r="2.2" fill="#EBF2FA" stroke="#163A70" strokeWidth="1.3" />
  </svg>
);
