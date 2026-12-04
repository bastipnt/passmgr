// Same WebAuthn calls as packages/crypto/src/biometric.ts (platform, UV required, PRF eval).
const out = document.getElementById("out");
const log = (line) => {
  out.textContent += `${line}\n`;
};
const run = (id, fn) =>
  document.getElementById(id).addEventListener("click", async () => {
    try {
      await fn();
    } catch (error) {
      log(`${id}: FAILED ${error?.name ?? ""} ${error?.message ?? error}`);
    }
  });
const hex = (buffer) =>
  Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, "0")).join("");

let credentialId;
let salt;

run("caps", async () => {
  log(`origin: ${location.origin}, rpId: ${location.hostname}`);
  log(`PublicKeyCredential: ${typeof window.PublicKeyCredential}`);
  log(`uvpa: ${await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()}`);
  log(`capabilities: ${JSON.stringify(await PublicKeyCredential.getClientCapabilities?.())}`);
});

run("enroll", async () => {
  salt = crypto.getRandomValues(new Uint8Array(32));
  const credential = await navigator.credentials.create({
    publicKey: {
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      rp: { id: location.hostname, name: "passmgr spike" },
      user: { id: crypto.getRandomValues(new Uint8Array(16)), name: "spike", displayName: "spike" },
      pubKeyCredParams: [{ alg: -7, type: "public-key" }],
      authenticatorSelection: {
        authenticatorAttachment: "platform",
        userVerification: "required",
        residentKey: "discouraged",
      },
      extensions: { prf: { eval: { first: salt } } },
    },
  });
  credentialId = credential.rawId;
  const prf = credential.getClientExtensionResults().prf;
  log(
    `created: id ${hex(credentialId).slice(0, 16)}..., prf: ${JSON.stringify({ enabled: prf?.enabled, hasResult: !!prf?.results?.first })}`,
  );
  if (prf?.results?.first) log(`prf output (create): ${hex(prf.results.first)}`);
});

run("unlock", async () => {
  if (!credentialId) throw new Error("enroll first (state is in memory only)");
  const assertion = await navigator.credentials.get({
    publicKey: {
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      rpId: location.hostname,
      allowCredentials: [{ id: credentialId, type: "public-key" }],
      userVerification: "required",
      extensions: { prf: { eval: { first: salt } } },
    },
  });
  const prf = assertion.getClientExtensionResults().prf;
  log(`prf output (get): ${prf?.results?.first ? hex(prf.results.first) : "NONE"}`);
});

const invoke = (cmd, args) => window.__TAURI__.core.invoke(cmd, args);
run("set", async () => {
  await invoke("keychain_set", { value: document.getElementById("secret").value });
  log("keychain: written");
});
run("get", async () => log(`keychain: ${JSON.stringify(await invoke("keychain_get"))}`));
run("del", async () => {
  await invoke("keychain_delete");
  log("keychain: deleted");
});
