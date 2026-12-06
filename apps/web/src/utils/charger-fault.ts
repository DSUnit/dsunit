export interface ConnectorFault {
  errorCode?: string;
  info?: string;
  vendorErrorCode?: string;
}

const OCPP_ERROR_LABELS: Record<string, string> = {
  ConnectorLockFailure: "枪锁故障",
  EVCommunicationError: "车辆通信故障",
  GroundFailure: "接地故障",
  HighTemperature: "过温保护",
  InternalError: "内部故障",
  LocalListConflict: "本地白名单冲突",
  OtherError: "其他故障",
  OverCurrentFailure: "过流故障",
  OverVoltage: "过压故障",
  PowerMeterFailure: "电表故障",
  PowerSwitchFailure: "电源开关故障",
  ReaderFailure: "读卡器故障",
  ResetFailure: "复位失败",
  UnderVoltage: "欠压故障",
  WeakSignal: "通信信号弱",
};

export function connectorFaultReason(connector: ConnectorFault): string {
  const reason = connector.errorCode
    ? OCPP_ERROR_LABELS[connector.errorCode] ?? connector.errorCode
    : "";
  return [reason, connector.info, connector.vendorErrorCode]
    .filter((value): value is string => Boolean(value?.trim()))
    .join(" · ") || "故障原因未上报";
}
