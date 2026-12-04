// The two settings that exist for development only: a mock Notion server and the Vite dev
// server. They are read from environment variables, and only when the app runs from source
// (`npm run dev`). An installed app ignores them: otherwise anything able to set an environment
// variable on the PC could send the Notion sign-in to another server, or load another page in
// the app's window. Electron-free, so it's unit tested in devSettings.test.cjs.

const NOTION_API_URL = 'https://api.notion.com/v1';

const isDevelopment = (isPackaged) => isPackaged === false;

/** Where Notion API calls go: api.notion.com, or NOTION_API_BASE_URL during development. */
function notionBaseUrl({ isPackaged, env }) {
  return (isDevelopment(isPackaged) && env?.NOTION_API_BASE_URL) || NOTION_API_URL;
}

/** The Vite dev server the window loads during development (VITE_DEV_SERVER_URL), or null. */
function devServerUrl({ isPackaged, env }) {
  return (isDevelopment(isPackaged) && env?.VITE_DEV_SERVER_URL) || null;
}

module.exports = { NOTION_API_URL, notionBaseUrl, devServerUrl };
