// Every user-visible portal string. `config.messages[locale]` overrides any key.
import { HubError } from 'admingate'


const en = {
  retry: 'Retry', cancel: 'Cancel', close: 'Close', save: 'Save', saved: 'Saved', create: 'Create', edit: 'Edit',
  delete: 'Delete', deleted: 'Deleted', reset: 'Reset', filter: 'Filter', empty: 'Nothing here yet', loadMore: 'Load more',
  copy: 'Copy', copied: 'Copied', copyFailed: 'Copy failed — select the text and copy it manually', actions: 'Actions',
  menu: 'Menu', apps: 'Apps', admin: 'Admin', account: 'Account', logout: 'Log out', super: 'Super admin',
  username: 'Username', password: 'Password', name: 'Name', description: 'Description', status: 'Status',
  createdAt: 'Created', updatedAt: 'Updated', enabled: 'Enabled', disabled: 'Disabled', enable: 'Enable', disable: 'Disable',
  active: 'Active', locked: 'Locked', 'password.min': 'At least {n} characters.',
  notFound: 'Page not found', 'notFound.desc': 'Check the address, or pick a page from the menu.',
  noPermission: 'No permission', 'noPermission.desc': 'Ask an administrator to grant you access to this page.',
  noApps: 'No apps yet', 'noApps.desc': 'You do not have access to any app. Ask an administrator for a role.',
  'app.failed': '{name} failed to load', 'app.badEntry': 'The app entry has no default export from defineApp().',
  'app.badProtocol': 'Unsupported app protocol {n}.',
  'login.subtitle': 'Sign in to continue', 'login.submit': 'Sign in', 'login.invalid': 'Wrong username or password.',
  'login.locked': 'Too many failed attempts. The account is locked for 15 minutes.',
  'login.rateLimited': 'Too many attempts. Wait a minute and try again.',
  'account.password': 'Change password', 'account.old': 'Current password', 'account.new': 'New password',
  'account.confirm': 'Repeat new password', 'account.mismatch': 'Passwords do not match.', 'account.submit': 'Change password',
  'account.changed': 'Password changed', 'account.othersRevoked': 'Your other sessions will be signed out.',
  'admin.admins': 'Admins', 'admin.roles': 'Roles', 'admin.apps': 'Apps', 'admin.permissions': 'Permissions', 'admin.audit': 'Audit log', 'admin.register-keys': 'Registration keys',
  'admins.new': 'New admin', 'admins.resetPassword': 'Reset password', 'admins.resetHint': 'All sessions of this admin are signed out.',
  'admins.sessions': 'Sessions', 'admins.noSessions': 'No active sessions', 'admins.kick': 'Sign out', 'admins.kickAll': 'Sign out everywhere',
  'admins.kicked': 'Signed out', 'admins.enabled': 'Admin enabled', 'admins.disabled': 'Admin disabled and signed out',
  'admins.super': 'Super admin', 'admins.superHint': 'Passes every permission check in every app.',
  'admins.superOf': 'Super admin of {app}', 'admins.rolesHint': "Roles within one app are granted on that app's Members tab.",
  members: 'Members', 'members.manage': 'Members and roles', 'members.note': 'Accounts are shared by all apps; here you decide what each one may do in this app.',
  'members.search': 'Search name or username', 'members.granted': 'With access only', 'members.access': 'Access in this app',
  'members.appSuper': 'App super admin', 'members.appSuperHint': 'Every permission of this app, including ones added later, and manages its roles and members. Nothing outside this app.',
  'members.viaTop': 'Via a top-level role', 'members.viaTopHint': 'A top-level role also grants permissions of this app; change it under Admins.',
  'members.none': 'No matching accounts', 'members.edit': 'Set access',
  'sessions.device': 'Device', 'sessions.lastActive': 'Last active', 'sessions.expires': 'Expires',
  'roles.top': 'Top-level roles', 'roles.topNote': 'Top-level roles can span apps. Roles of a single app are managed in that app.',
  'roles.appNote': 'Roles of this app only contain permissions of this app.',
  'roles.new': 'New role', 'roles.none': 'No roles yet', 'roles.delete': 'Delete role',
  'roles.deleteConfirm': 'Delete the role "{name}"? Admins holding it lose its permissions.',
  'perm.code': 'Code', 'perm.type': 'Type', 'perm.app': 'App', 'perm.allApps': 'All apps', 'perm.menu': 'Menu', 'perm.api': 'API',
  'perm.note': 'Declared by each app in its code and pushed on deploy.', 'perm.unused': 'Unused', 'perm.unusedOnly': 'Unused only', 'perm.delete': 'Delete permission',
  'perm.deleteConfirm': 'It is also removed from every role:',
  'apps.ownNote': 'Apps you are the super admin of.', 'apps.owner': 'Default super admin', 'apps.ownerMe': 'Me', 'apps.new': 'New app', 'apps.code': 'Code', 'apps.codeHint': 'Lowercase letters, digits and dashes; used in URLs and permission codes.',
  'apps.codeInvalid': 'Invalid or reserved code.', 'apps.version': 'Version', 'apps.sort': 'Sort', 'apps.published': 'Published',
  'apps.publishedBy': 'Published by', 'apps.unpublished': 'Not published', 'apps.apiBase': 'API base URL',
  'apps.apiBaseHint': "The app's backend; sub-app requests go to this URL.", 'apps.settings': 'Settings', 'apps.versions': 'Versions',
  'apps.keys': 'Keys', 'apps.entry': 'Entry', 'apps.protocol': 'Protocol', 'apps.pages': 'Pages', 'apps.current': 'Current',
  'apps.noVersions': 'Nothing published yet', 'apps.rollback': 'Roll back',
  'apps.rollbackConfirm': 'Make {version} the current version of {code}? Users get it on their next page load.',
  'apps.rolledBack': 'Rolled back to {version}',
  'keys.new': 'New key', 'keys.none': 'No keys yet', 'keys.kind': 'Kind', 'keys.prefix': 'Key', 'keys.created': 'Created',
  'keys.lastUsed': 'Last used', 'keys.service': 'Service', 'keys.publish': 'Publish',
  'keys.serviceHint': 'For the app backend (SDK, gateway): authz, introspect, manifest push.',
  'keys.publishHint': 'For CI: publish and roll back this app.', 'keys.revoke': 'Revoke', 'keys.revoked': 'Revoked',
  'keys.revokedOk': 'Key revoked', 'keys.revokeConfirm': 'Revoke "{name}"? Anything using it stops working.',
  'keys.secretTitle': 'Key created', 'keys.once': 'Copy the key now. It is shown only once.',
  'reg.note': 'An app deployed with one of these keys registers itself on first deploy. A key can only touch the apps it registered.',
  'reg.none': 'No registration keys yet', 'reg.hint': 'Set it as ADMINGATE_REGISTER_KEY in the deploy pipeline. Anyone holding it can publish code into this portal: use one key per team.',
  'reg.ownerHint': 'Becomes super admin of every app this key registers.', 'reg.apps': 'Registered apps', 'reg.rotate': 'Rotate',
  'reg.rotateConfirm': 'Issue a new secret for "{name}"? The old one stops working at once; its apps stay. If it leaked, also revoke the service keys it issued: they are named "auto" on each app\'s Keys tab.',
  'reg.revokeConfirm': 'Revoke "{name}"? Deploys using it stop working. Its running apps are not affected, but then need their own keys. To replace a leaked secret, rotate it instead.',
  'audit.at': 'Time', 'audit.actor': 'Actor', 'audit.action': 'Action', 'audit.target': 'Target', 'audit.target_type': 'Target type',
  'audit.target_id': 'Target ID', 'audit.before': 'Before', 'audit.after': 'After', 'audit.none': 'No entries match',
  'err.network': 'Cannot reach the server. Check your connection.', 'err.unknown': 'Something went wrong.',
  'err.forbidden': 'You do not have permission for this action.', 'err.not_found': 'Not found.',
  'err.unauthenticated': 'Your session has ended. Sign in again.', 'err.rate_limited': 'Too many requests. Try again shortly.',
  'err.internal': 'Server error. Try again later.', 'err.bad_request': 'The request was rejected as invalid. Check the form and try again.',
  'err.conflict': 'This conflicts with existing data (it may already exist). Refresh and try again.',
  'err.account_locked': 'Too many failed attempts. The account is locked for 15 minutes.',
  'err.unsupported_protocol': 'Unsupported app protocol.', 'err.invalid_service_key': 'Invalid service key.',
  'err.route_not_declared': 'This API route is not declared by the app.', 'err.authz_unavailable': 'Authorization service unavailable. Try again later.',
  'err.invalid_app_code': 'Invalid or reserved app code.', 'err.invalid_username': 'Usernames use letters, digits and . _ @ - (at most 64).',
  'err.password_too_short': 'The password must be at least 10 characters.', 'err.wrong_password': 'The current password is incorrect.',
  'err.username_taken': 'This username is already taken.',
  'err.permission_in_use': 'A top-level role still grants this permission. Ask a top-level admin to remove it there first.',
}

export type MessageKey = keyof typeof en

const zh: Record<MessageKey, string> = {
  retry: '重试', cancel: '取消', close: '关闭', save: '保存', saved: '已保存', create: '创建', edit: '编辑',
  delete: '删除', deleted: '已删除', reset: '重置', filter: '筛选', empty: '暂无数据', loadMore: '加载更多',
  copy: '复制', copied: '已复制', copyFailed: '复制失败，请手动选中复制', actions: '操作',
  menu: '菜单', apps: '应用', admin: '管理', account: '账户', logout: '退出登录', super: '超级管理员',
  username: '用户名', password: '密码', name: '名称', description: '描述', status: '状态',
  createdAt: '创建时间', updatedAt: '更新时间', enabled: '已启用', disabled: '已停用', enable: '启用', disable: '停用',
  active: '正常', locked: '已锁定', 'password.min': '至少 {n} 个字符。',
  notFound: '页面不存在', 'notFound.desc': '请检查地址，或从菜单选择页面。',
  noPermission: '没有权限', 'noPermission.desc': '请联系管理员为你开通此页面的权限。',
  noApps: '暂无应用', 'noApps.desc': '你还没有任何应用的权限，请联系管理员分配角色。',
  'app.failed': '{name} 加载失败', 'app.badEntry': '应用入口没有 defineApp() 的默认导出。',
  'app.badProtocol': '不支持的应用协议 {n}。',
  'login.subtitle': '登录以继续', 'login.submit': '登录', 'login.invalid': '用户名或密码错误。',
  'login.locked': '失败次数过多，账户已锁定 15 分钟。',
  'login.rateLimited': '尝试过于频繁，请稍候一分钟再试。',
  'account.password': '修改密码', 'account.old': '当前密码', 'account.new': '新密码',
  'account.confirm': '再次输入新密码', 'account.mismatch': '两次输入的密码不一致。', 'account.submit': '修改密码',
  'account.changed': '密码已修改', 'account.othersRevoked': '你的其他登录会话将被注销。',
  'admin.admins': '管理员', 'admin.roles': '角色', 'admin.apps': '应用', 'admin.permissions': '权限', 'admin.audit': '审计日志', 'admin.register-keys': '注册密钥',
  'admins.new': '新建管理员', 'admins.resetPassword': '重置密码', 'admins.resetHint': '该管理员的所有会话都会被注销。',
  'admins.sessions': '会话', 'admins.noSessions': '没有活动会话', 'admins.kick': '踢下线', 'admins.kickAll': '全部踢下线',
  'admins.kicked': '已踢下线', 'admins.enabled': '管理员已启用', 'admins.disabled': '管理员已停用并下线',
  'admins.super': '超级管理员', 'admins.superHint': '通过所有应用的全部权限检查。',
  'admins.superOf': '{app} 超级管理员', 'admins.rolesHint': '单个应用内的角色，在该应用的“成员”页分配。',
  members: '成员', 'members.manage': '成员与角色', 'members.note': '账号是所有应用共用的，这里只决定每个人在本应用里能做什么。',
  'members.search': '搜索名称或用户名', 'members.granted': '只看有权限的', 'members.access': '本应用内的权限',
  'members.appSuper': '应用超级管理员', 'members.appSuperHint': '拥有本应用全部权限（以后新增的也自动包含），并管理本应用的角色和成员；管不了本应用以外的任何东西。',
  'members.viaTop': '来自顶层角色', 'members.viaTopHint': '此人的顶层角色也包含本应用的权限，需到“管理员”页调整。',
  'members.none': '没有匹配的账号', 'members.edit': '设置权限',
  'sessions.device': '设备', 'sessions.lastActive': '最近活动', 'sessions.expires': '过期时间',
  'roles.top': '顶层角色', 'roles.topNote': '顶层角色可以跨应用。单个应用的角色在该应用里管理。',
  'roles.appNote': '本应用的角色只能包含本应用的权限。',
  'roles.new': '新建角色', 'roles.none': '还没有角色', 'roles.delete': '删除角色',
  'roles.deleteConfirm': '删除角色“{name}”？持有它的管理员将失去对应权限。',
  'perm.code': '权限码', 'perm.type': '类型', 'perm.app': '应用', 'perm.allApps': '全部应用', 'perm.menu': '菜单', 'perm.api': '接口',
  'perm.note': '由各应用在自己的代码里声明，部署时推送上来。', 'perm.unused': '已废弃', 'perm.unusedOnly': '只看已废弃', 'perm.delete': '删除权限',
  'perm.deleteConfirm': '同时会从所有角色中移除：',
  'apps.ownNote': '你担任超级管理员的应用。', 'apps.owner': '默认超级管理员', 'apps.ownerMe': '我', 'apps.new': '新建应用', 'apps.code': '应用代码', 'apps.codeHint': '小写字母、数字和短横线；用于网址和权限码。',
  'apps.codeInvalid': '代码不合法或为保留字。', 'apps.version': '版本', 'apps.sort': '排序', 'apps.published': '发布',
  'apps.publishedBy': '发布人', 'apps.unpublished': '未发布', 'apps.apiBase': '接口地址',
  'apps.apiBaseHint': '应用后端地址；子应用请求发往这里。', 'apps.settings': '设置', 'apps.versions': '版本',
  'apps.keys': '密钥', 'apps.entry': '入口', 'apps.protocol': '协议', 'apps.pages': '页面', 'apps.current': '当前',
  'apps.noVersions': '还没有发布过', 'apps.rollback': '回滚',
  'apps.rollbackConfirm': '把 {code} 的当前版本切换为 {version}？用户下次加载页面时生效。',
  'apps.rolledBack': '已回滚到 {version}',
  'keys.new': '新建密钥', 'keys.none': '还没有密钥', 'keys.kind': '类型', 'keys.prefix': '密钥', 'keys.created': '创建',
  'keys.lastUsed': '最近使用', 'keys.service': '服务', 'keys.publish': '发布',
  'keys.serviceHint': '给应用后端（SDK、网关）用：鉴权、令牌校验、推送声明。',
  'keys.publishHint': '给 CI 用：发布和回滚此应用。', 'keys.revoke': '吊销', 'keys.revoked': '已吊销',
  'keys.revokedOk': '密钥已吊销', 'keys.revokeConfirm': '吊销“{name}”？使用它的服务将立即失效。',
  'keys.secretTitle': '密钥已创建', 'keys.once': '请立即复制，密钥只显示这一次。',
  'reg.note': '用注册密钥部署的应用，首次部署时会自动注册。每把密钥只能操作由它注册的应用。',
  'reg.none': '还没有注册密钥', 'reg.hint': '在部署流水线里设为 ADMINGATE_REGISTER_KEY。持有它的人可以向本门户发布代码，建议每个团队一把。',
  'reg.ownerHint': '由这把密钥注册的应用，默认由此人担任超级管理员。', 'reg.apps': '已注册的应用', 'reg.rotate': '换发',
  'reg.rotateConfirm': '为“{name}”换发新密钥？旧密钥立即失效，已注册的应用不变。如果是泄露了，还要在各应用的“密钥”页吊销它签发的服务密钥（名称为 auto）。',
  'reg.revokeConfirm': '吊销“{name}”？用它的部署会失败；已在运行的应用不受影响，但之后要改用各自的密钥。如果只是泄露了，请改用“换发”。',
  'audit.at': '时间', 'audit.actor': '操作人', 'audit.action': '动作', 'audit.target': '对象', 'audit.target_type': '对象类型',
  'audit.target_id': '对象 ID', 'audit.before': '修改前', 'audit.after': '修改后', 'audit.none': '没有匹配的记录',
  'err.network': '无法连接服务器，请检查网络。', 'err.unknown': '出错了。',
  'err.forbidden': '你没有执行此操作的权限。', 'err.not_found': '不存在。',
  'err.unauthenticated': '登录已失效，请重新登录。', 'err.rate_limited': '请求过于频繁，请稍后再试。',
  'err.internal': '服务器错误，请稍后再试。', 'err.bad_request': '请求无效，请检查填写内容后重试。',
  'err.conflict': '与现有数据冲突（可能已存在），请刷新后重试。',
  'err.account_locked': '失败次数过多，账户已锁定 15 分钟。',
  'err.unsupported_protocol': '不支持的应用协议。', 'err.invalid_service_key': '服务密钥无效。',
  'err.route_not_declared': '应用没有声明这个接口路由。', 'err.authz_unavailable': '鉴权服务暂不可用，请稍后再试。',
  'err.invalid_app_code': '应用代码不合法或为保留字。', 'err.invalid_username': '用户名只能用字母、数字和 . _ @ -，最多 64 个字符。',
  'err.password_too_short': '密码至少 10 个字符。', 'err.wrong_password': '当前密码不正确。',
  'err.username_taken': '该用户名已被使用。',
  'err.permission_in_use': '顶层角色仍在使用这个权限，请先让顶层管理员从角色里移除。',
}

const BASE: Record<string, Record<string, string>> = { en, 'zh-CN': zh }

/** t(key, vars?, fallback?) — '{name}' placeholders are filled from vars. */
export type T = (key: string, vars?: Record<string, string | number>, fallback?: string) => string

export const pickLocale = (configured?: string) =>
  configured === 'en' || configured === 'zh-CN' ? configured : navigator.language.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en'

export function createT(locale: string, overrides: Record<string, Record<string, string>> = {}): T {
  const table: Record<string, string> = { ...en, ...BASE[locale], ...overrides[locale] }
  return (key, vars = {}, fallback) => (table[key] ?? fallback ?? key).replace(/\{(\w+)\}/g, (m, k) => String(vars[k] ?? m))
}

/** Every `error` code the server (and SDK) can return; each has an `err.<code>` message in both tables. */
export const ERROR_CODES = [
  'bad_request', 'unauthenticated', 'forbidden', 'not_found', 'conflict', 'account_locked', 'rate_limited', 'internal',
  'unsupported_protocol', 'invalid_service_key', 'route_not_declared', 'authz_unavailable',
  'invalid_app_code', 'invalid_username', 'password_too_short', 'wrong_password', 'username_taken', 'permission_in_use',
] as const

/** A localized message for any error. Unknown server codes get the generic text, never the server's English message. */
export function errorText(t: T, e: unknown): string {
  if (e instanceof HubError) return t(`err.${e.code}`, {}, t('err.unknown'))
  if (e instanceof TypeError) return t('err.network')
  return e instanceof Error ? e.message : String(e)
}
