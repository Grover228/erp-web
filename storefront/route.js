/* Keep existing ERP sessions, PWA launches and deep links working on the same origin.
   The public page does not load React or contact Supabase. */
(() => {
  const query = new URLSearchParams(location.search);
  const hash = new URLSearchParams(location.hash.replace(/^#/, ""));
  const legacy = ["erp_screen","ozon_tab","code","token_hash","error","error_code","error_description"].some(key => query.has(key))
    || query.get("valera") === "1" || query.get("assistant") === "valera"
    || location.hash === "#valera" || ["access_token","refresh_token","error","error_code","error_description"].some(key => hash.has(key))
    || location.pathname === "/index.html";
  const standalone = ["standalone","fullscreen","minimal-ui"].some(mode => window.matchMedia("(display-mode: " + mode + ")").matches)
    || navigator.standalone === true;
  let session = false;
  try {
    // Only test existence; never parse, transmit, or print the token.
    session = localStorage.getItem("__ERP_AUTH_STORAGE_KEY__") !== null;
  } catch {}
  if (legacy || standalone || (session && query.get("site") !== "1")) {
    location.replace("/erp/" + location.search + location.hash);
  }
})();
