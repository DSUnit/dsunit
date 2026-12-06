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
];

function homeFor(user: User): string {
  return user.role === "partner" ? "/partner" : "/ops";
}

function roleName(user: User): string {
  if (user.role === "partner") return "服务伙伴";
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
            <ProtectedPage user={user} allowed={user?.role !== "partner"}>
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
            <Workspace area="桩企测试" onLogout={handleLogout}>
              <LabPage />
            </Workspace>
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
  const links =
    area === "运营管理"
      ? [
          { to: "/ops/overview", label: "总览与设备监控", icon: "总" },
          { to: "/ops/billing", label: "订单与计费分账", icon: "账" },
          { to: "/ops/rfid", label: "RFID 卡片与账本", icon: "卡" },
          { to: "/ops/work-orders", label: "服务工单管理", icon: "单" },
          ...(user?.role === "super_admin"
            ? [{ to: "/ops/lab-reports", label: "桩企测评审核", icon: "审" }]
            : []),
        ]
      : area === "服务伙伴"
        ? [
            { to: "/partner", label: "我的工单", icon: "单" },
            { to: "/lab", label: "桩企测试", icon: "测" },
          ]
        : [
            { to: "/lab", label: "测试工作台", icon: "测" },
            { to: "/login", label: "运营平台登录", icon: "登" },
          ];

  return (
    <div className="min-h-screen md:flex">
      <aside className="flex w-full flex-col border-b border-[#e5e7eb] bg-white md:min-h-screen md:w-60 md:border-b-0 md:border-r">
        <div className="flex h-[68px] items-center gap-3 border-b border-slate-100 px-5">
          <div className="grid h-9 w-9 place-items-center rounded-lg bg-[#1e3a5f] text-xs font-bold tracking-wide text-white">
            DS
          </div>
          <div>
            <div className="text-sm font-semibold tracking-wide text-slate-900">
              DSUnit
            </div>
            <div className="text-[11px] text-slate-500">充电设施管理平台</div>
          </div>
        </div>
        <div className="px-4 pt-6">
          <p className="px-2 text-[10px] font-semibold tracking-[0.14em] text-slate-400">
            {area.toUpperCase()}
          </p>
          <nav className="mt-3 space-y-1">
            {links.map((link) => (
              <NavLink
                key={link.to}
                to={link.to}
                className={({ isActive }) =>
                  `flex items-center gap-3 rounded-md px-3 py-2.5 text-sm transition-colors ${isActive ? "bg-[#eef3f8] font-medium text-[#1e3a5f]" : "text-slate-600 hover:bg-slate-50"}`
                }
              >
                <span className="grid h-6 w-6 place-items-center rounded border border-current/15 text-[11px]">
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
        <header className="flex h-[68px] items-center justify-between border-b border-[#e5e7eb] bg-white px-5 md:px-8">
          <div className="text-sm text-slate-500">
            控制台 <span className="mx-2 text-slate-300">/</span>
            <span className="font-medium text-slate-800">{area}</span>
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
                  className="grid h-9 w-9 place-items-center rounded-full bg-[#e8eef5] text-sm font-semibold text-[#1e3a5f]"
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
                  className="font-medium text-[#1e3a5f] hover:underline"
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
    <main className="flex min-h-screen flex-col bg-[#f5f7fa]">
      <header className="flex h-[72px] items-center border-b border-slate-200 bg-white px-6 md:px-12">
        <NavLink to="/login" className="flex items-center gap-3">
          <span className="grid h-9 w-9 place-items-center rounded-lg bg-[#1e3a5f] text-xs font-bold text-white">
            DS
          </span>
          <span className="text-sm font-semibold tracking-wide text-slate-900">
            DSUnit
          </span>
        </NavLink>
        <div className="ml-auto text-sm text-slate-500">
          充电设施运营与测试平台
        </div>
      </header>
      <div className="mx-auto grid w-full max-w-6xl flex-1 items-center gap-12 px-6 py-12 lg:grid-cols-[1fr_420px]">
        <section className="hidden lg:block">
          <p className="text-sm font-medium tracking-wide text-[#1e3a5f]">
            DSUNIT CHARGING PLATFORM
          </p>
          <h1 className="mt-5 max-w-xl text-4xl font-semibold leading-tight tracking-tight text-slate-900">
            让充电设施运营，
            <br />
            清晰而可靠。
          </h1>
          <p className="mt-5 max-w-lg text-base leading-7 text-slate-600">
            统一管理场站运营、服务工单与 OCPP 设备测试。使用分配给您的工作账号安全登录。
          </p>
          <div className="mt-10 flex items-center gap-5 text-sm text-slate-500">
            <span className="flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-emerald-500" />
              服务运行正常
            </span>
            <span className="h-4 border-l border-slate-300" />
            <NavLink to="/lab" className="font-medium text-[#1e3a5f] hover:underline">
              无需账号？进入桩企测试
            </NavLink>
          </div>
        </section>
        <Card className="p-7 shadow-sm sm:p-9">
          <p className="text-xs font-semibold tracking-[0.16em] text-slate-400">
            欢迎使用 DSUNIT
          </p>
          <h2 className="mt-2 text-2xl font-semibold text-slate-900">登录账号</h2>
          <p className="mt-2 text-sm text-slate-500">
            请使用您的运营或服务伙伴账号继续
          </p>
          <form className="mt-7 space-y-4" onSubmit={(event) => void submit(event)}>
            <label className="block">
              <span className="mb-1.5 block text-sm font-medium text-slate-700">
                用户名
              </span>
              <input
                autoComplete="username"
                required
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                className="h-11 w-full rounded-md border border-slate-300 bg-white px-3 text-sm outline-none transition focus:border-[#1e3a5f] focus:ring-2 focus:ring-[#1e3a5f]/10"
                placeholder="请输入用户名"
              />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-sm font-medium text-slate-700">
                密码
              </span>
              <input
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className="h-11 w-full rounded-md border border-slate-300 bg-white px-3 text-sm outline-none transition focus:border-[#1e3a5f] focus:ring-2 focus:ring-[#1e3a5f]/10"
                placeholder="请输入密码"
              />
            </label>
            {error && (
              <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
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
                  className="rounded border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-600 transition hover:border-[#1e3a5f] hover:text-[#1e3a5f]"
                  title={account.title}
                >
                  {account.username}
                </button>
              ))}
            </div>
            <NavLink
              to="/lab"
              className="mt-5 inline-flex text-xs font-medium text-[#1e3a5f] hover:underline lg:hidden"
            >
              不需要运营账号？进入桩企测试 →
            </NavLink>
          </div>
        </Card>
      </div>
      <footer className="border-t border-slate-200 px-6 py-4 text-center text-xs text-slate-400">
        © 2026 DSUnit · 充电设施运营管理系统
      </footer>
    </main>
  );
}

function LoadingPage() {
  return (
    <main className="grid min-h-screen place-items-center">
      <div className="flex items-center gap-3 text-sm text-slate-500">
        <span className="h-4 w-4 animate-spin rounded-full border-2 border-slate-300 border-t-[#1e3a5f]" />
        正在连接 DSUnit…
      </div>
    </main>
  );
}

function NotFoundPage() {
  return (
    <main className="grid min-h-screen place-items-center px-6 text-center">
      <div>
        <p className="text-5xl font-semibold text-[#1e3a5f]">404</p>
        <h1 className="mt-3 text-lg font-semibold">页面不存在</h1>
        <p className="mt-2 text-sm text-slate-500">请检查地址或返回工作台。</p>
        <NavLink className="mt-5 inline-block text-sm font-medium text-[#1e3a5f]" to="/">
          返回首页
        </NavLink>
      </div>
    </main>
  );
}
