<!DOCTYPE html>
<html lang="en">
    <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <title>Laravel starter</title>
        <style>
            :root {
              color-scheme: light dark;
              --background: #ffffff;
              --text: #171717;
              --muted: #595959;
              font-family: system-ui, sans-serif;
              line-height: 1.6;
              background: var(--background);
              color: var(--text);
            }

            @media (prefers-color-scheme: dark) {
              :root {
                --background: #111111;
                --text: #ededed;
                --muted: #a3a3a3;
              }
            }

            body {
              margin: 0;
            }

            main {
              max-width: 36rem;
              margin: 0 auto;
              padding: 6rem 1.5rem;
            }

            h1 {
              margin: 0 0 0.5rem;
              font-size: 2rem;
              line-height: 1.2;
              letter-spacing: -0.02em;
            }

            p {
              margin: 0 0 1rem;
              color: var(--muted);
            }

            a {
              color: var(--text);
              text-underline-offset: 0.2em;
            }

            code {
              font-family: ui-monospace, monospace;
              font-size: 0.9em;
              color: var(--text);
            }
        </style>
    </head>
    <body>
        <main>
          <h1>Laravel starter</h1>
          <p>Your app is running on Deku. Edit <code>overrides/resources/views/welcome.blade.php</code> and deploy again to change this page.</p>
          <p><a href="/health">Health check</a></p>
        </main>
    </body>
</html>
