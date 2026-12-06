import type { User } from "../api/client";
import { OpsConsole } from "./OpsConsole";
import { LabWorkspace } from "./LabWorkspace";
import { PartnerWorkspace } from "./PartnerWorkspace";

export function OpsPage({ user }: { user: User }) {
  return <OpsConsole user={user} />;
}

export function PartnerPage({ user }: { user: User }) {
  return <PartnerWorkspace user={user} />;
}

export function LabPage() {
  return <LabWorkspace />;
}
