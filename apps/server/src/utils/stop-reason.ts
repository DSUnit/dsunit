const STOP_REASON_LABELS: Record<string, string> = {
  USER_MANUAL_STOP: "远程主动停止",
  Remote: "远程主动停止",
  FORCE_CLOSED_BY_OPS: "强制停止",
  LOW_BALANCE_AUTO_STOP: "费用耗尽停止",
  SAFETY_BUFFER_AUTO_STOP: "费用耗尽停止",
  Local: "刷卡/本地停止",
  UnlockCommand: "刷卡/本地停止",
  DeAuthorized: "刷卡/本地停止",
  EVDisconnected: "拔枪停止",
  PowerLoss: "断电/异常停止",
  EmergencyStop: "急停停止",
  HardReset: "断电/异常停止",
  Reboot: "断电/异常停止",
  SoftReset: "断电/异常停止",
  Other: "断电/异常停止",
  Normal: "正常停止",
  STOP_TIMEOUT_30S: "停止指令超时",
  START_TIMEOUT_45S: "启桩超时（45 秒未收到桩端启动响应）",
  REMOTE_START_REJECTED: "充电桩拒绝远程启动",
  SERVER_RESTARTED_BEFORE_SESSION_START: "启桩期间服务重启中断",
};

export function stopReasonLabel(reason: string | undefined): string | undefined {
  if (!reason) return undefined;
  return STOP_REASON_LABELS[reason] ?? reason;
}
