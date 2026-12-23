import base from "./playwright.config";
export default { ...base, webServer: { command: "npm start", url: "http://127.0.0.1:3460/login", reuseExistingServer: false, timeout: 60_000 }, reporter: "list" };
