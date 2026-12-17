// "Remember username and password" on the sign-in page. The username is kept in localStorage; the password
// only ever goes to the browser's password manager. Sub-apps share this origin and JavaScript realm, so a
// password in localStorage would be readable by all of them.
const KEY = 'admingate.username'

type PasswordCredentialCtor = new (init: { id: string; password: string }) => Credential

export function rememberedUsername(): string {
  try {
    return localStorage.getItem(KEY) ?? ''
  } catch {
    return '' // storage blocked by the browser
  }
}

/** Called after a successful sign-in; never throws, remembering is best effort. */
export async function remember(on: boolean, username: string, password: string): Promise<void> {
  try {
    if (on) localStorage.setItem(KEY, username)
    else localStorage.removeItem(KEY)
    // Chromium over https or localhost. Firefox and Safari have no such API and offer to save by themselves.
    const Ctor = (globalThis as { PasswordCredential?: PasswordCredentialCtor }).PasswordCredential
    if (!on || !Ctor) return
    await navigator.credentials.store(new Ctor({ id: username, password }))
    // The browser fills the form by itself; scripts must not be able to read the password back silently.
    await navigator.credentials.preventSilentAccess()
  } catch {
    // storage or password manager unavailable
  }
}
