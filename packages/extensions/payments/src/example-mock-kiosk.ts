import type {
  PaymentBridge,
  PaymentSessionControl,
  SessionStoppedPayload,
} from "@dsunit/ocpp-core";

/**
 * Reference PaymentBridge template for standalone Kiosk / PSP engineers.
 * Demonstrates how a hardware-independent payment terminal starts a session
 * and settles payment upon receiving final verified meter readings.
 */
export class MockKioskBridge implements PaymentBridge {
  public readonly id = "mock-kiosk";
  public readonly displayName = "Mock Standalone Payment Kiosk";

  private control?: PaymentSessionControl;

  async initialize(control: PaymentSessionControl): Promise<void> {
    this.control = control;
  }

  /** Example trigger called when a driver taps a bank card on the physical Kiosk */
  async simulateCardTap(
    organizationId: string,
    chargePointId: string,
    connectorId: number,
    preAuthId: string
  ) {
    if (!this.control) {
      throw new Error("MockKioskBridge is not initialized.");
    }
    return this.control.startSession({
      organizationId,
      chargePointId,
      connectorId,
      externalRefId: preAuthId,
      idTag: `KIOSK_${preAuthId.slice(0, 12)}`,
    });
  }

  async onSessionStopped(event: SessionStoppedPayload): Promise<void> {
    const kwh = event.totalEnergyWh / 1000;
    // In a real adapter, call the PSP API to capture funds using event.externalRefId
    console.info(
      `[MockKioskBridge] Ready to settle ref=${event.externalRefId ?? "n/a"} energy=${kwh.toFixed(3)} kWh`
    );
  }
}
