import { useLayoutEffect, useState, type ReactNode } from "react";

// Leave the last committed screen in place, inert, while the next directory resolves.
// Only the content changes identity. The header, navigation and queue stay mounted.
export function Scene({ id, pending, children }: { id: string; pending: boolean; children: ReactNode }) {
  const [last, setLast] = useState<{ id: string; children: ReactNode }>();
  useLayoutEffect(() => {
    if (!pending) setLast({ id, children });
  }, [id, pending, children]);
  const hold = pending && last;
  return (
    <div className="scene" key={hold ? last.id : id} inert={!!hold} aria-busy={pending}>
      {hold ? last.children : children}
    </div>
  );
}
