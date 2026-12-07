"use client";

/**
 * Sets data-theme before paint so there is no flash. Dark is the default.
 * Rendered as a real script on the server and inert text on the client (avoids React's script warning).
 */
const code = `(function(){try{var t=localStorage.getItem('ifonly.theme');if(t!=='light'&&t!=='dark'){t=window.matchMedia('(prefers-color-scheme: light)').matches?'light':'dark'}document.documentElement.setAttribute('data-theme',t)}catch(e){document.documentElement.setAttribute('data-theme','dark')}})()`;

export function ThemeScript() {
  return (
    <script
      type={typeof window === "undefined" ? "text/javascript" : "text/plain"}
      suppressHydrationWarning
      dangerouslySetInnerHTML={{ __html: code }}
    />
  );
}
