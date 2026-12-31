// Asks for the PIN once on each device, and remembers it there. It keeps other people out of the app on this phone.
// It is not strong protection: the page is public, and four digits can be guessed by a program.
const SALT = "1d997bd7eaac99ef68146734", HASH = "5cd4ac13fad60b023ed037868f6c6921ede846129a398d9e916256b582824f2e", ROUNDS = 300000;
const bytes = hex => Uint8Array.from(hex.match(/../g), x => parseInt(x, 16));
async function right(pin) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveBits"]);
  const got = new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: bytes(SALT), iterations: ROUNDS }, key, 256));
  return bytes(HASH).every((b, i) => b === got[i]);
}
const OPEN = "trackcam-unlocked";
export const unlocked = () => { try { return localStorage.getItem(OPEN) === HASH; } catch (_) { return false; } };
let wrong = 0;
export function ask(form, input, note, done) {
  let busy = false;
  const go = async () => {
    if (busy || input.value.length !== 4) return; busy = true; input.disabled = true; note.textContent = "";
    const ok = await right(input.value).catch(() => false); input.value = "";
    if (ok) { try { localStorage.setItem(OPEN, HASH); } catch (_) {} return done(); }
    if (++wrong % 5) note.textContent = "Wrong PIN. Try again.";
    else for (let s = 30; s; s--) { note.textContent = `Too many tries. Wait ${s} seconds.`; await new Promise(r => setTimeout(r, 1000)); }
    if (!(wrong % 5)) note.textContent = "";
    input.disabled = false; busy = false; input.focus();
  };
  input.addEventListener("input", () => { input.value = input.value.replace(/\D/g, "").slice(0, 4); go(); });
  form.addEventListener("submit", e => { e.preventDefault(); go(); });
  input.focus();
}
