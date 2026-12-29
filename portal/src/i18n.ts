import { ApiError } from './api'

const en = {
  cancel: 'Cancel', close: 'Close', save: 'Save', saved: 'Saved', retry: 'Retry', copy: 'Copy', copied: 'Copied', done: 'Done', clear: 'Clear', more: 'Load more', none: 'None',
  username: 'Username', password: 'Password', name: 'Name', status: 'Status', optional: 'optional', generate: 'Generate', showPassword: 'Show password',
  'password.min': 'At least 10 characters.', disabled: 'Disabled', locked: 'Locked', never: 'Never signed in', lastLogin: 'Last sign-in {at}', signedIn: 'Last sign-in',
  noMatch: 'Nothing matches', notFound: 'There is no such page', 'notFound.desc': 'Check the address, or pick a page above.',
  denied: 'You may not open this page', 'denied.desc': 'Ask the admin of this system for the permission.',
  noSystem: 'No system yet', 'noSystem.desc': 'Ask an admin to let you into one.', noPages: 'Nothing here for you yet', 'noPages.desc': 'Ask the admin of this system for a role.',
  'discard': 'Discard the changes?', 'discard.desc': 'What you filled in here is not saved yet.', 'discard.yes': 'Discard', 'discard.no': 'Keep editing', 'nav.noMenu': 'Its menu cannot be read', 'roles.all': 'All of “{name}”',
  'err.unreachable': 'This system cannot be reached', 'unreachable.desc': 'It may be busy updating. Try again in a moment; the other systems are not affected.',
  offline: 'AdminGate cannot be reached', 'offline.desc': 'Check the connection. This page tries again by itself.',

  'login.title': 'Sign in', 'login.slogan': 'One account for all your systems', 'login.remember': 'Remember username and password', 'login.forgot': 'Forgot your password? Ask an admin to reset it.',
  'nav.where': 'You are here', 'nav.manageSystems': 'Manage systems', 'systems.enter': 'Open', 'systems.enterOne': 'Open {name}', 'nav.all': 'All systems', 'nav.searchPages': 'Search pages', 'nav.search': 'Search systems', 'nav.manage': 'Manage', 'nav.manageUsers': 'Users and roles', 'nav.account': 'Account', 'nav.pages': 'Pages',
  'account.password': 'Change password', 'account.logout': 'Sign out', 'account.old': 'Current password', 'account.new': 'New password', 'account.again': 'New password again',
  'account.mismatch': 'The two do not match.', 'account.changed': 'Password changed. Your other devices are signed out.',

  systems: 'Systems', 'systems.new': 'Add system', 'systems.empty': 'Add your first system', 'systems.emptyDesc': 'It takes the addresses of its frontend and its backend.',
  'systems.admins': 'Admins: {list}. {n} users in all.', 'systems.code': 'Code', 'systems.codeHint': 'In its addresses: /{code}/… Lowercase letters, digits and dashes; cannot be changed later.',
  'systems.icon': 'Icon', 'systems.sort': 'Order', 'systems.sortHint': 'Smaller comes first.',
  'systems.web': 'Frontend address', 'systems.webHint': 'Where AdminGate reaches it, such as http://orders-web, or https://… across the internet. Not the address for browsers.',
  'systems.api': 'Backend address', 'systems.apiHint': 'Such as http://orders-api:9000. Empty for a frontend without one.',
  'systems.adminPassword': 'Password of its admin', 'systems.adminHint': 'An account {user} is made to run it.',
  'systems.added': '{name} is added', 'systems.handOver': 'Hand this account to whoever runs it. The password is not shown again.',
  'systems.ok': 'Working', 'systems.checking': 'Checking', 'systems.bad': 'Not answering', 'systems.off': 'Disabled', 'systems.noBackend': 'No backend',
  'systems.webOk': 'Frontend answers, {n} pages in its menu', 'systems.apiOk': 'Backend answers, {n} permissions', 'systems.recheck': 'Check again',
  'systems.unknownPerms': 'The menu asks for permissions the backend does not declare, so only admins see those pages: {list}',
  'systems.disable': 'Disable', 'systems.enable': 'Enable', 'systems.disableBody': 'Nobody can enter {name} until it is enabled again. Nothing is deleted.',
  'systems.delete': 'Delete', 'systems.deleteBody': '{name} goes with its users, roles and grants, and with the admin account made for it if that runs nothing else. This cannot be undone. The system itself is not touched.',
  'problem.web.unreachable': 'The frontend cannot be reached', 'problem.web.not_found': 'The frontend answers, but has no menu file admin.json there', 'problem.web.unauthorized': 'The frontend refuses AdminGate',
  'problem.web.status': 'The frontend answers with an error', 'problem.web.invalid': 'admin.json is not valid',
  'problem.api.unreachable': 'The backend cannot be reached', 'problem.api.not_found': 'The backend answers, but does not know /_admingate/manifest', 'problem.api.unauthorized': 'The backend does not accept the signature of AdminGate. Check its ADMINGATE_URL and the code of the system',
  'problem.api.status': 'The backend answers with an error', 'problem.api.invalid': 'The permissions of the backend are not valid',

  admins: 'Admins', 'admins.new': 'New account', 'admins.search': 'Search name or username', 'admins.all': 'All', 'admins.top': 'Top-level admins', 'admins.system': 'System admins', 'admins.shared': 'Shared accounts',
  'admins.topOne': 'Top-level admin', 'admins.systemOne': 'System admin', 'admins.sharedOne': 'Shared account',
  'admins.topHint': 'Manages systems and admins, and enters every system with all permissions.', 'admins.systemHint': 'Runs the systems you choose: all their permissions, their users and roles.', 'admins.sharedHint': 'For someone who works in several systems. The admin of each lets the account in and gives it roles there.',
  'admins.runs': 'Runs', 'admins.enters': 'Enters', 'admins.nowhere': 'Not in any system yet', 'admins.adminOf': 'Runs these systems', 'admins.adminOfHint': 'Where unticked, the account leaves the system.',
  'admins.pick': 'Choose at least one system.', 'admins.created': 'The account is ready', 'admins.you': 'You', 'admins.deleteBody': 'The account of {name} is deleted, with its roles in all systems. This cannot be undone. What it did stays in the activity.',

  users: 'Users', roles: 'Roles', 'users.new': 'New user', 'users.add': 'Add user', 'users.create': 'New user', 'users.join': 'Existing account', 'users.joinHint': 'An account the top level made for several systems, or a user removed earlier. The password stays as it is.',
  'users.empty': 'No users yet', 'users.adminBadge': 'Admin', 'users.sharedBadge': 'Shared account', 'users.adminNote': 'Admins of the system are managed by the top level.', 'users.sharedNote': 'The name and password of this account are managed by the top level.',
  'users.noRoles': 'No role', 'users.rolesNone': 'There are no roles yet. Create one on the Roles tab, then give it here.', 'users.everything': 'All permissions',
  'users.disable': 'Disable', 'users.enable': 'Enable', 'users.disableBody': '{name} cannot enter until enabled again. The roles are kept.', 'users.remove': 'Remove', 'users.removeBody': '{name} loses all roles here. Adding the account again starts from nothing.',
  'users.reset': 'Reset password', 'users.resetBody': 'The new password for {name}. All devices are signed out.', 'users.resetDone': 'Hand these over. The password is not shown again.',
  'roles.new': 'New role', 'roles.empty': 'No roles yet', 'roles.emptyDesc': 'A role is a set of permissions you give to users.', 'roles.users': '{n} users', 'roles.perms': 'Permissions', 'roles.count': '{n} permissions', 'roles.search': 'Search permissions',
  'roles.noPerms': 'The backend declares no permissions yet.', 'roles.gone': 'No longer in the code', 'roles.stale': 'The backend does not answer. These are the permissions read last time.',
  'roles.delete': 'Delete role', 'roles.deleteBody': 'Whoever has the role "{name}" loses what it grants.', 'roles.name': 'Role name',

  audit: 'Activity', 'audit.search': 'Search who or what', 'audit.empty': 'Nothing has happened yet', 'audit.ip': 'Address', 'audit.by': 'Who', 'audit.action': 'What', 'audit.at': 'Time', 'audit.target': 'Concerning', 'audit.from': 'before', 'audit.to': 'after',
  'action.login': 'Signed in', 'action.login.failed': 'Failed to sign in', 'action.logout': 'Signed out', 'action.password.changed': 'Changed the password',
  'action.system.created': 'Added a system', 'action.system.updated': 'Changed a system', 'action.system.deleted': 'Deleted a system', 'action.admin.created': 'Created an account', 'action.admin.updated': 'Changed an account', 'action.admin.deleted': 'Deleted an account',
  'action.user.created': 'Created a user', 'action.user.added': 'Let an account in', 'action.user.updated': 'Changed a user', 'action.user.removed': 'Removed a user', 'action.role.created': 'Created a role', 'action.role.updated': 'Changed a role', 'action.role.deleted': 'Deleted a role',
  'field.name': 'Name', 'field.icon': 'Icon', 'field.web_url': 'Frontend address', 'field.api_url': 'Backend address', 'field.sort': 'Order', 'field.enabled': 'Enabled', 'field.roles': 'Roles', 'field.perms': 'Permissions',
  'field.password_reset': 'Password reset', 'field.systems': 'Systems', 'field.admin_of': 'Runs', 'field.top': 'Top-level admin', 'field.reason': 'Reason', 'field.code': 'Code', yes: 'yes', no: 'no',

  'err.network': 'AdminGate cannot be reached. Check the connection.', 'err.unknown': 'Something went wrong.', 'err.internal': 'Server error. Try again later.', 'err.bad_request': 'Something in the form is not valid.',
  'err.unauthenticated': 'You are signed out. Sign in again.', 'err.forbidden': 'You may not do this.', 'err.not_found': 'It no longer exists. Reload the page.', 'err.cross_site': 'The request came from another site and was refused.',
  'err.wrong_login': 'Wrong username or password.', 'err.no_cookie': 'The password is right, but the browser did not keep the sign-in. Open this page over https. Only to try it out over http, start AdminGate with ADMINGATE_COOKIE_SECURE=false.', 'err.someone_else': 'Someone else has signed in. The page reloads.', 'err.rate_limited': 'Too many attempts. Wait a minute.', 'err.account_locked': 'Too many wrong passwords. Try again in 15 minutes, or have the password reset.',
  'err.wrong_password': 'The current password is wrong.', 'err.password_too_short': 'A password has 10 to 200 characters.', 'err.invalid_username': 'Usernames are letters, digits and . _ @ -', 'err.username_taken': 'This username is taken.', 'err.was_removed': 'A user of this name was removed from this system. Bring the account back under “Existing account”.', 'err.account_enabled': 'Disable the account first.',
  'err.invalid_code': 'This code is not valid or is reserved.', 'err.code_taken': 'This code is taken.', 'err.invalid_url': 'Addresses look like http://host:port', 'err.still_enabled': 'Disable the system first.', 'err.yourself': 'You cannot do this to your own account.',
  'err.no_such_account': 'There is no shared account of this name. For someone new, create a user.', 'err.already_member': 'This account is in the system already.', 'err.role_taken': 'There is a role of this name already.', 'err.unknown_perm': 'The backend no longer declares one of these permissions. Reload the page.',
  'err.is_admin': 'Admins of the system are managed by the top level.', 'err.shared_account': 'This account is managed by the top level.', 'err.taken': 'It exists already.',
}
export type Key = keyof typeof en

const zh: Record<Key, string> = {
  cancel: '取消', close: '关闭', save: '保存', saved: '已保存', retry: '重试', copy: '复制', copied: '已复制', done: '完成', clear: '清除', more: '加载更多', none: '无',
  username: '用户名', password: '密码', name: '姓名', status: '状态', optional: '选填', generate: '换一个', showPassword: '显示密码',
  'password.min': '至少 10 位。', disabled: '已停用', locked: '已锁定', never: '从未登录', lastLogin: '最近登录 {at}', signedIn: '最近登录',
  noMatch: '没有匹配的结果', notFound: '没有这个页面', 'notFound.desc': '请检查地址，或从上方选择页面。',
  denied: '你没有这个页面的权限', 'denied.desc': '需要的话，请联系本系统的管理员。',
  noSystem: '还没有可以进入的系统', 'noSystem.desc': '请联系管理员把你加进系统。', noPages: '这里还没有你能用的页面', 'noPages.desc': '请联系本系统的管理员分配角色。',
  'discard': '放弃修改？', 'discard.desc': '这里填的内容还没有保存。', 'discard.yes': '放弃', 'discard.no': '继续编辑', 'nav.noMenu': '读不到它的菜单', 'roles.all': '“{name}”的全部权限',
  'err.unreachable': '这个系统暂时连不上', 'unreachable.desc': '它可能正在更新或维护，请稍后再试。其他系统不受影响。',
  offline: '暂时连不上服务器', 'offline.desc': '请检查网络，恢复后会自动继续。',

  'login.title': '登录', 'login.slogan': '一个账号，进入所有系统', 'login.remember': '记住账号密码', 'login.forgot': '忘记密码？请联系管理员重置。',
  'nav.where': '当前位置', 'nav.manageSystems': '管理系统', 'systems.enter': '进入', 'systems.enterOne': '进入 {name}', 'nav.all': '全部系统', 'nav.searchPages': '搜索页面', 'nav.search': '搜索系统', 'nav.manage': '管理', 'nav.manageUsers': '用户与角色', 'nav.account': '账号', 'nav.pages': '页面',
  'account.password': '修改密码', 'account.logout': '退出登录', 'account.old': '当前密码', 'account.new': '新密码', 'account.again': '再输一次新密码',
  'account.mismatch': '两次输入的不一样。', 'account.changed': '密码已修改，其他设备已退出登录',

  systems: '系统', 'systems.new': '添加系统', 'systems.empty': '添加第一个系统', 'systems.emptyDesc': '只要填它的前端地址和后端地址。',
  'systems.admins': '管理员：{list}。共 {n} 个用户。', 'systems.code': '代号', 'systems.codeHint': '用在网址里：/{code}/…。小写字母、数字、短横线，以后不能改。',
  'systems.icon': '图标', 'systems.sort': '排序', 'systems.sortHint': '数字小的在前。',
  'systems.web': '前端地址', 'systems.webHint': 'AdminGate 访问得到的地址，例如 http://orders-web；走公网时用 https://。不是给浏览器用的。',
  'systems.api': '后端地址', 'systems.apiHint': '例如 http://orders-api:9000。只有前端时留空。',
  'systems.adminPassword': '管理员密码', 'systems.adminHint': '会自动创建账号 {user} 来管理它。',
  'systems.added': '{name} 已添加', 'systems.handOver': '把这个账号交给它的负责人。密码只显示这一次。',
  'systems.ok': '正常', 'systems.checking': '检查中', 'systems.bad': '有问题', 'systems.off': '已停用', 'systems.noBackend': '没有后端',
  'systems.webOk': '前端正常，菜单里有 {n} 个页面', 'systems.apiOk': '后端正常，声明了 {n} 项权限', 'systems.recheck': '重新检查',
  'systems.unknownPerms': '菜单用到了后端没有声明的权限，这些页面只有管理员看得到：{list}',
  'systems.disable': '停用', 'systems.enable': '启用', 'systems.disableBody': '停用后谁都进不了{name}，重新启用即可恢复，不会删除任何东西。',
  'systems.delete': '删除', 'systems.deleteBody': '{name}的用户、角色和授权会一起删除，随它创建的管理员账号如果没有用在别的系统，也一起删除。无法恢复。系统本身不受影响。',
  'problem.web.unreachable': '连不上前端', 'problem.web.not_found': '前端能访问，但没有菜单文件 admin.json', 'problem.web.unauthorized': '前端拒绝了 AdminGate 的访问',
  'problem.web.status': '前端返回了错误', 'problem.web.invalid': 'admin.json 的内容不对',
  'problem.api.unreachable': '连不上后端', 'problem.api.not_found': '后端能访问，但没有 /_admingate/manifest', 'problem.api.unauthorized': '后端不认 AdminGate 的签名，请检查它的 ADMINGATE_URL 和系统代号',
  'problem.api.status': '后端返回了错误', 'problem.api.invalid': '后端声明的权限不对',

  admins: '管理员', 'admins.new': '新建账号', 'admins.search': '搜索姓名或用户名', 'admins.all': '全部', 'admins.top': '顶层管理员', 'admins.system': '系统管理员', 'admins.shared': '跨系统账号',
  'admins.topOne': '顶层管理员', 'admins.systemOne': '系统管理员', 'admins.sharedOne': '跨系统账号',
  'admins.topHint': '管理系统和管理员，也能进入所有系统，拥有全部权限。', 'admins.systemHint': '管理选中的系统：拥有全部权限，并管理它的用户和角色。', 'admins.sharedHint': '给需要用多个系统的人。由各系统的管理员加进去，各自分配角色。',
  'admins.runs': '管理', 'admins.enters': '使用', 'admins.nowhere': '还没有加入任何系统', 'admins.adminOf': '管理这些系统', 'admins.adminOfHint': '取消勾选，就会移出那个系统。',
  'admins.pick': '请至少选一个系统。', 'admins.created': '账号已创建', 'admins.you': '你自己', 'admins.deleteBody': '{name}的账号和在各系统的角色会一起删除，无法恢复。以前的操作记录会保留。',

  users: '用户', roles: '角色', 'users.new': '新建用户', 'users.add': '添加用户', 'users.create': '新建用户', 'users.join': '已有账号', 'users.joinHint': '顶层建好的跨系统账号，或以前移出的用户。密码不变。',
  'users.empty': '还没有用户', 'users.adminBadge': '管理员', 'users.sharedBadge': '跨系统账号', 'users.adminNote': '系统管理员由顶层管理，这里不能修改。', 'users.sharedNote': '这个账号的姓名和密码由顶层管理。',
  'users.noRoles': '没有角色', 'users.rolesNone': '还没有角色。先到“角色”里新建，再回来分配。', 'users.everything': '全部权限',
  'users.disable': '停用', 'users.enable': '启用', 'users.disableBody': '停用后{name}不能进入本系统，角色会保留，重新启用即可恢复。', 'users.remove': '移出系统', 'users.removeBody': '{name}在本系统的角色会全部清空，再加回来要重新分配。',
  'users.reset': '重置密码', 'users.resetBody': '给{name}设一个新密码，已登录的设备都会退出。', 'users.resetDone': '请把账号和密码交给本人。密码只显示这一次。',
  'roles.new': '新建角色', 'roles.empty': '还没有角色', 'roles.emptyDesc': '角色是一组权限，建好后分给用户。', 'roles.users': '{n} 人', 'roles.perms': '权限', 'roles.count': '{n} 项权限', 'roles.search': '搜索权限',
  'roles.noPerms': '后端还没有声明任何权限。', 'roles.gone': '代码里已经没有', 'roles.stale': '现在连不上后端，显示的是上次读到的权限。',
  'roles.delete': '删除角色', 'roles.deleteBody': '持有角色“{name}”的人会失去它带来的权限。', 'roles.name': '角色名称',

  audit: '操作记录', 'audit.search': '搜索操作人或对象', 'audit.empty': '还没有记录', 'audit.ip': 'IP 地址', 'audit.by': '操作人', 'audit.action': '操作', 'audit.at': '时间', 'audit.target': '对象', 'audit.from': '之前', 'audit.to': '之后',
  'action.login': '登录', 'action.login.failed': '登录失败', 'action.logout': '退出登录', 'action.password.changed': '修改了密码',
  'action.system.created': '添加了系统', 'action.system.updated': '修改了系统', 'action.system.deleted': '删除了系统', 'action.admin.created': '新建了账号', 'action.admin.updated': '修改了账号', 'action.admin.deleted': '删除了账号',
  'action.user.created': '新建了用户', 'action.user.added': '加入了账号', 'action.user.updated': '修改了用户', 'action.user.removed': '移出了用户', 'action.role.created': '新建了角色', 'action.role.updated': '修改了角色', 'action.role.deleted': '删除了角色',
  'field.name': '名称', 'field.icon': '图标', 'field.web_url': '前端地址', 'field.api_url': '后端地址', 'field.sort': '排序', 'field.enabled': '启用', 'field.roles': '角色', 'field.perms': '权限',
  'field.password_reset': '重置了密码', 'field.systems': '系统', 'field.admin_of': '管理的系统', 'field.top': '顶层管理员', 'field.reason': '原因', 'field.code': '代号', yes: '是', no: '否',

  'err.network': '连不上服务器，请检查网络。', 'err.unknown': '出错了，请重试。', 'err.internal': '服务器出错了，请稍后再试。', 'err.bad_request': '有内容填得不对，请检查。',
  'err.unauthenticated': '登录已失效，请重新登录。', 'err.forbidden': '你没有权限这样做。', 'err.not_found': '它已经不存在了，请刷新页面。', 'err.cross_site': '请求来自其他网站，已拒绝。',
  'err.wrong_login': '用户名或密码不对。', 'err.no_cookie': '密码是对的，但浏览器没有保存登录状态。请用 https 打开；只是用 http 试用的话，启动 AdminGate 时设 ADMINGATE_COOKIE_SECURE=false。', 'err.someone_else': '已经换了人登录，页面会重新加载。', 'err.rate_limited': '尝试太频繁，请过一分钟再试。', 'err.account_locked': '密码错误次数太多，请 15 分钟后再试，或请管理员重置密码。',
  'err.wrong_password': '当前密码不对。', 'err.password_too_short': '密码要 10 到 200 位。', 'err.invalid_username': '用户名只能用字母、数字和 . _ @ -', 'err.username_taken': '这个用户名已经有人用了。', 'err.was_removed': '本系统移出过这个用户。请在“已有账号”里把账号加回来。', 'err.account_enabled': '请先停用这个账号。',
  'err.invalid_code': '代号不符合要求，或是保留的词。', 'err.code_taken': '这个代号已经用过了。', 'err.invalid_url': '地址要像这样：http://主机:端口', 'err.still_enabled': '请先停用这个系统。', 'err.yourself': '不能对自己的账号这样做。',
  'err.no_such_account': '没有这个跨系统账号。如果是新人，请用“新建用户”。', 'err.already_member': '这个账号已经在本系统里了。', 'err.role_taken': '已经有同名的角色了。', 'err.unknown_perm': '有权限已经不在后端的代码里了，请刷新页面。',
  'err.is_admin': '系统管理员由顶层管理。', 'err.shared_account': '这个账号由顶层管理。', 'err.taken': '已经存在了。',
}

// The language of the browser, unless the other one was chosen here.
const LOCALE = 'admingate:locale'
const chosen = (() => {
  try {
    return localStorage.getItem(LOCALE)
  } catch {
    return null // storage is blocked, or there is none
  }
})()
export const locale = /^zh/i.test(chosen ?? navigator.language) ? 'zh-CN' : 'en'
export const otherLanguage = locale === 'en' ? '中文' : 'English'
export function switchLanguage() {
  localStorage.setItem(LOCALE, locale === 'en' ? 'zh-CN' : 'en')
  location.reload()
}
export const messages = { en, zh }
const table: Record<string, string> = locale === 'en' ? en : zh

export function t(key: Key, vars: Record<string, string | number> = {}): string {
  return (table[key] ?? key).replace(/\{(\w+)\}/g, (m, k) => String(vars[k] ?? m))
}
/** t for keys made at runtime: undefined when there is no such text. */
export const maybe = (key: string): string | undefined => table[key]

export const list = (items: string[]) => items.join(locale === 'en' ? ', ' : '、')
export const time = (at: string) => new Date(at).toLocaleString(locale, { dateStyle: locale === 'en' ? 'medium' : 'short', timeStyle: 'short' })

export function errorText(e: unknown): string {
  if (e instanceof ApiError) return maybe(`err.${e.code}`) ?? e.message
  return t('err.unknown')
}
