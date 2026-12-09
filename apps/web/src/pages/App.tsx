import { useEffect, useState } from "react";
import {
  Navigate,
  NavLink,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";
import {
  DSUnitMark,
  IconBilling,
  IconLabAudit,
  IconOverview,
  IconPartners,
  IconRfid,
  IconSites,
  IconTestAccounts,
  IconWorkOrder,
} from "../components/BrandAssets";
import { LoginVisualPanel } from "../components/LoginVisualPanel";
import {
  ApiError,
  getCurrentUser,
  signIn,
  signOut,
  type User,
} from "../api/client";
import { Button, Card, StatusBadge, Toast } from "../components/ui";
import { LabPage, OpsPage, PartnerPage } from "./sections";

type AuthState = "loading" | "ready" | "error";
type Notice = { message: string; tone?: "success" | "error" };

const demoAccounts = [
  { username: "admin", password: "dsunit2026", title: "总控管理员" },
  { username: "pilot_mz", password: "123456", title: "试点场站" },
  { username: "gov_mz", password: "123456", title: "政企场站" },
  { username: "hotel_mz", password: "123456", title: "酒店场站" },
  { username: "partner_mz", password: "123456", title: "服务伙伴" },
  { username: "vendor_demo", password: "vendor2026", title: "桩企测试方" },
];

function homeFor(user: User): string {
  if (user.role === "partner") return "/partner";
  if (user.role === "vendor") return "/lab";
  return "/ops";
}

function roleName(user: User): string {
  if (user.role === "partner") return "服务伙伴";
  if (user.role === "vendor") return "桩企测试方";
  if (user.role === "super_admin") return "平台管理员";
  return "场站管理员";
}

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authState, setAuthState] = useState<AuthState>("loading");
  const [authError, setAuthError] = useState("");
  const [notice, setNotice] = useState<Notice | null>(null);
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    let active = true;
    getCurrentUser()
      .then(({ user: currentUser }) => {
        if (active) setUser(currentUser);
      })
      .catch((error: unknown) => {
        if (!active) return;
        if (!(error instanceof ApiError) || error.status !== 401) {
          setAuthError(error instanceof Error ? error.message : "无法连接服务");
          setAuthState("error");
          return;
        }
      })
      .finally(() => {
        if (active) setAuthState((state) => (state === "error" ? state : "ready"));
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (authState !== "ready" || !user) return;
    if (location.pathname === "/") navigate(homeFor(user), { replace: true });
    if (location.pathname === "/login") navigate(homeFor(user), { replace: true });
  }, [authState, location.pathname, navigate, user]);

  async function handleLogin(username: string, password: string) {
    const result = await signIn(username, password);
    setUser(result.user);
    setNotice({ message: `欢迎回来，${result.user.displayName}`, tone: "success" });
    navigate(homeFor(result.user), { replace: true });
  }

  async function handleLogout() {
    try {
      await signOut();
      setUser(null);
      setNotice(null);
      navigate("/login", { replace: true });
    } catch (error) {
      setNotice({
        message: error instanceof Error ? error.message : "退出登录失败",
      });
    }
  }

  if (authState === "loading") {
    return <LoadingPage />;
  }
  if (authState === "error") {
    return (
      <main className="grid min-h-screen place-items-center px-6">
        <Card className="max-w-md p-7">
          <p className="text-sm font-semibold text-red-700">服务连接失败</p>
          <p className="mt-2 text-sm text-slate-600">{authError}</p>
          <p className="mt-4 text-sm text-slate-500">
            请确认 DSUnit 服务已启动后刷新页面。
          </p>
        </Card>
      </main>
    );
  }

  return (
    <>
      <Routes>
        <Route
          path="/login"
          element={<LoginPage onLogin={handleLogin} />}
        />
        <Route
          path="/ops/*"
          element={
            <ProtectedPage user={user} allowed={user?.role === "super_admin" || user?.role === "tenant_admin"}>
              {user && (
                <Workspace
                  area="运营管理"
                  user={user}
                  roleLabel={roleName(user)}
                  onLogout={handleLogout}
                >
                  <OpsPage user={user} />
                </Workspace>
              )}
            </ProtectedPage>
          }
        />
        <Route
          path="/partner"
          element={
            <ProtectedPage user={user} allowed={user?.role === "partner"}>
              {user && (
                <Workspace
                  area="服务伙伴"
                  user={user}
                  roleLabel={roleName(user)}
                  onLogout={handleLogout}
                >
                  <PartnerPage user={user} />
                </Workspace>
              )}
            </ProtectedPage>
          }
        />
        <Route
          path="/lab"
          element={
            <ProtectedPage user={user} allowed={user?.role === "vendor"}>
              {user && (
                <Workspace
                  area="桩企测试方"
                  user={user}
                  roleLabel={roleName(user)}
                  onLogout={handleLogout}
                >
                  <LabPage />
                </Workspace>
              )}
            </ProtectedPage>
          }
        />
        <Route
          path="/"
          element={user ? <Navigate to={homeFor(user)} replace /> : <Navigate to="/login" replace />}
        />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
      {notice && (
        <Toast
          message={notice.message}
          tone={notice.tone}
          onDismiss={() => setNotice(null)}
        />
      )}
    </>
  );
}

function ProtectedPage({
  user,
  allowed,
  children,
}: {
  user: User | null;
  allowed: boolean;
  children: React.ReactNode;
}) {
  const location = useLocation();
  if (!user) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }
  return allowed ? <>{children}</> : <Navigate to={homeFor(user)} replace />;
}

function Workspace({
  area,
  user,
  roleLabel,
  onLogout,
  children,
}: {
  area: string;
  user?: User | null;
  roleLabel?: string;
  onLogout: () => void;
  children: React.ReactNode;
}) {
  const location = useLocation();
  const links =
    area === "运营管理"
      ? [
          { to: "/ops/overview", label: "总览与设备监控", icon: <IconOverview /> },
          { to: "/ops/billing", label: "订单与计费分账", icon: <IconBilling /> },
          { to: "/ops/rfid", label: "RFID 卡片与账本", icon: <IconRfid /> },
          { to: "/ops/work-orders", label: "服务工单管理", icon: <IconWorkOrder /> },
          ...(user?.role === "super_admin"
            ? [
                { to: "/ops/lab-reports", label: "桩企测评审核", icon: <IconLabAudit /> },
                { to: "/ops/sites", label: "场站管理", icon: <IconSites /> },
                { to: "/ops/partners", label: "安装维护商", icon: <IconPartners /> },
                { to: "/ops/test-accounts", label: "集成测试账号", icon: <IconTestAccounts /> },
              ]
            : []),
        ]
      : area === "服务伙伴"
        ? [
            { to: "/partner", label: "我的工单", icon: "单" },
          ]
        : [
            { to: "/lab", label: "测试工作台", icon: "测" },
          ];
  const routeLabels: Record<string, string> = {
    "/ops/overview": "总览与设备监控",
    "/ops/billing": "订单与计费分账",
    "/ops/rfid": "RFID 卡片与账本",
    "/ops/work-orders": "服务工单管理",
    "/ops/lab-reports": "桩企测评审核",
    "/ops/sites": "场站管理",
    "/ops/partners": "安装维护商",
    "/ops/test-accounts": "集成测试账号",
    "/partner": "我的工单",
    "/lab": "OCPP 设备测试工作台",
  };
  const breadcrumbLabels = [
    area,
    ...(routeLabels[location.pathname] ? [routeLabels[location.pathname]] : []),
  ];

  return (
    <div className="min-h-screen md:flex">
      <aside className="flex w-full flex-col border-b border-[#DCE4F0] bg-white md:min-h-screen md:w-60 md:border-b-0 md:border-r">
        <div className="flex h-[68px] items-center gap-3 border-b border-slate-100 px-5">
          <DSUnitMark size={38} />
          <div>
            <div className="text-sm font-semibold tracking-wide text-slate-900">
              DSUnit
            </div>
            <div className="text-[11px] text-slate-500">充电设施管理平台</div>
          </div>
        </div>
        <div className="px-4 pt-3">
          <nav className="space-y-1">
            {links.map((link) => (
              <NavLink
                key={link.to}
                to={link.to}
                className={({ isActive }) =>
                  `flex items-center gap-3 rounded-md px-3 py-2.5 text-sm transition-colors ${isActive ? "bg-[#EBF2FA] font-medium text-[#163A70]" : "text-slate-600 hover:bg-slate-50"}`
                }
              >
                <span className="grid h-6 w-6 shrink-0 place-items-center rounded border border-current/15">
                  {link.icon}
                </span>
                {link.label}
              </NavLink>
            ))}
          </nav>
        </div>
        <div className="mt-auto hidden border-t border-slate-100 p-4 md:block">
          <div className="rounded-md bg-slate-50 px-3 py-2.5">
            <div className="text-xs font-medium text-slate-700">DSUnit Console</div>
            <div className="mt-1 text-[11px] text-slate-500">版本 0.1 · 稳定运行</div>
          </div>
        </div>
      </aside>
      <div className="min-w-0 flex-1">
        <header className="flex h-[68px] items-center justify-between border-b border-[#DCE4F0] bg-white px-5 md:px-8">
          <div className="flex min-w-0 items-center gap-2 text-sm text-slate-500">
            {breadcrumbLabels.map((label, index) => (
              <span key={label} className="flex shrink-0 items-center gap-2">
                {index > 0 && <span className="text-slate-300">/</span>}
                <span className={index === breadcrumbLabels.length - 1 ? "font-medium text-slate-800" : ""}>
                  {label}
                </span>
              </span>
            ))}
          </div>
          <div className="flex items-center gap-3">
            {user ? (
              <>
                <div className="hidden text-right sm:block">
                  <div className="text-sm font-medium text-slate-800">
                    {user.displayName}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {roleLabel} · {user.username}
                  </div>
                </div>
                <div
                  className="grid h-9 w-9 place-items-center rounded-full bg-[#EBF2FA] text-sm font-semibold text-[#163A70]"
                  title={user.displayName}
                >
                  {user.displayName.slice(0, 1)}
                </div>
                <Button variant="secondary" className="px-3 py-2" onClick={onLogout}>
                  退出
                </Button>
              </>
            ) : (
              <div className="flex items-center gap-2 text-sm text-slate-600">
                <StatusBadge status="online">访客模式</StatusBadge>
                <NavLink
                  to="/login"
                  className="font-medium text-[#163A70] hover:underline"
                >
                  运营账号登录
                </NavLink>
              </div>
            )}
          </div>
        </header>
        <main className="mx-auto max-w-[1440px] px-5 py-7 md:px-8 md:py-9">
          {children}
        </main>
      </div>
    </div>
  );
}

function LoginPage({
  onLogin,
}: {
  onLogin: (username: string, password: string) => Promise<void>;
}) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      await onLogin(username.trim(), password);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "登录失败，请稍后重试");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="min-h-screen bg-[#F6F8FC] lg:flex">
      <LoginVisualPanel />
      <section className="flex min-h-screen min-w-0 flex-1 flex-col lg:w-[45%] lg:flex-none">
        <header className="flex h-[72px] items-center justify-between border-b border-[#DCE4F0] bg-white px-6 md:px-10 lg:justify-end">
          <NavLink to="/login" className="flex items-center gap-3 lg:hidden">
            <DSUnitMark size={36} />
            <span className="text-sm font-semibold tracking-wide text-slate-900">DSUnit</span>
          </NavLink>
          <div className="text-sm text-slate-500">充电设施运营与测试平台</div>
        </header>
        <div className="flex flex-1 items-center justify-center px-5 py-10 sm:px-8">
          <Card className="w-full max-w-md p-7 shadow-sm sm:p-9">
            <p className="text-xs font-semibold tracking-[0.16em] text-slate-400">
              欢迎使用 DSUNIT
            </p>
            <h2 className="mt-2 text-2xl font-semibold text-slate-900">登录账号</h2>
            <p className="mt-2 text-sm text-slate-500">
              请使用运营、服务伙伴或桩企测试账号继续
            </p>
            <form className="mt-7 space-y-4" onSubmit={(event) => void submit(event)}>
            <label htmlFor="login-username" className="block">
              <span className="mb-1.5 block text-sm font-medium text-slate-700">
                用户名
              </span>
              <input
                id="login-username"
                autoComplete="username"
                required
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? "login-error" : undefined}
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                className="h-11 w-full rounded-md border border-[#DCE4F0] bg-white px-3 text-sm outline-none transition focus:border-[#163A70] focus:ring-2 focus:ring-[#163A70]/10"
                placeholder="请输入用户名"
              />
            </label>
            <label htmlFor="login-password" className="block">
              <span className="mb-1.5 block text-sm font-medium text-slate-700">
                密码
              </span>
              <input
                id="login-password"
                type="password"
                autoComplete="current-password"
                required
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? "login-error" : undefined}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className="h-11 w-full rounded-md border border-[#DCE4F0] bg-white px-3 text-sm outline-none transition focus:border-[#163A70] focus:ring-2 focus:ring-[#163A70]/10"
                placeholder="请输入密码"
              />
            </label>
            {error && (
              <p id="login-error" role="alert" aria-live="assertive" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
                {error}
              </p>
            )}
            <Button className="h-11 w-full" disabled={submitting}>
              {submitting ? "正在登录…" : "登录"}
            </Button>
            </form>
            <div className="mt-7 border-t border-slate-100 pt-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-500">演示账号</span>
              <span className="text-[11px] text-slate-400">点击填入登录名和密码</span>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              {demoAccounts.map((account) => (
                <button
                  key={account.username}
                  type="button"
                  onClick={() => {
                    setUsername(account.username);
                    setPassword(account.password);
                    setError("");
                  }}
                  className="rounded-full border border-[#DCE4F0] bg-white px-3 py-1.5 text-xs text-slate-600 transition hover:border-[#163A70] hover:text-[#163A70]"
                  title={account.title}
                >
                  {account.username}
                </button>
              ))}
            </div>
            </div>
          </Card>
        </div>
        <footer className="border-t border-[#DCE4F0] px-6 py-4 text-center text-xs text-slate-400">
          © 2026 DSUnit · 充电设施运营管理系统
        </footer>
      </section>
    </main>
  );
}

function LoadingPage() {
  return (
    <main className="grid min-h-screen place-items-center">
      <div role="status" className="flex items-center gap-3 text-sm text-slate-500">
        <span
          aria-hidden="true"
          className="h-4 w-4 rounded-full border-2 border-slate-300 border-t-[#163A70] motion-safe:animate-spin"
        />
        正在连接 DSUnit…
      </div>
    </main>
  );
}

function NotFoundPage() {
  return (
    <main className="grid min-h-screen place-items-center px-6 text-center">
      <div>
        <p className="text-5xl font-semibold text-[#163A70]">404</p>
        <h1 className="mt-3 text-lg font-semibold">页面不存在</h1>
        <p className="mt-2 text-sm text-slate-500">请检查地址或返回工作台。</p>
        <NavLink className="mt-5 inline-block text-sm font-medium text-[#163A70]" to="/">
          返回首页
        </NavLink>
      </div>
    </main>
  );
}
