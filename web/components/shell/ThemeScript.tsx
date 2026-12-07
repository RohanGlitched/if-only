/** Sets data-theme before paint so there is no flash. Dark is the default. */
export function ThemeScript() {
  const code = `(function(){try{var t=localStorage.getItem('ifonly.theme');if(t!=='light'&&t!=='dark'){t=window.matchMedia('(prefers-color-scheme: light)').matches?'light':'dark'}document.documentElement.setAttribute('data-theme',t)}catch(e){document.documentElement.setAttribute('data-theme','dark')}})()`;
  return <script dangerouslySetInnerHTML={{ __html: code }} />;
}
