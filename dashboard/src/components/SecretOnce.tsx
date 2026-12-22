import { Check, Copy } from 'lucide-react';
import { useState } from 'react';
import { Button, toast } from './ui';

/** A secret that is shown once, with the button that copies it. Key it by the secret. */
export function SecretOnce({ secret, children }: { secret: string; children: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="bg-accent-wash/40 px-4 py-3.5">
      <p className="text-[13px] font-medium">{children}</p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <code className="rounded-ui min-w-0 flex-1 basis-[220px] border border-line bg-surface px-2.5 py-1.5 font-mono text-[12.5px] break-all">
          {secret}
        </code>
        <Button
          size="sm"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(secret);
              setCopied(true);
            } catch {
              toast('Select the token and copy it', 'warn');
            }
          }}
        >
          {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
          {copied ? 'Copied' : 'Copy token'}
        </Button>
      </div>
    </div>
  );
}
