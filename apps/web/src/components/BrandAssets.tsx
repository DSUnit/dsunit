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

/** 6. 场站管理：场站建筑轮廓 + 充电泊位 */
export const IconSites: React.FC<IconProps> = ({ className = '', size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" className={className} aria-hidden="true">
    <path
      d="M3.25 16.75H16.75"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
    />
    <path
      d="M4.75 16.75V5.25C4.75 4.42 5.42 3.75 6.25 3.75H11.25C12.08 3.75 12.75 4.42 12.75 5.25V16.75"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M12.75 8.5H15C15.69 8.5 16.25 9.06 16.25 9.75V16.75"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M7.5 7.25H10M7.5 10.25H10M8.75 16.75V13.5"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
    />
  </svg>
);

/** 7. 安装维护商：工程扳手 + 运维服务 */
export const IconPartners: React.FC<IconProps> = ({ className = '', size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" className={className} aria-hidden="true">
    <path
      d="M12.95 4.3A3.75 3.75 0 0 0 8.55 9.45L4.3 13.7A1.45 1.45 0 0 0 6.35 15.75L10.6 11.5A3.75 3.75 0 0 0 15.75 7.1L13.6 9.25L10.8 6.45L12.95 4.3Z"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

/** 8. 集成测试账号：协议终端 + 测试节点 */
export const IconTestAccounts: React.FC<IconProps> = ({ className = '', size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" className={className} aria-hidden="true">
    <rect
      x="2.75"
      y="3.75"
      width="14.5"
      height="12.5"
      rx="2.25"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M6.25 8L8.75 10L6.25 12"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M10.75 12H13.75"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
    />
  </svg>
);
