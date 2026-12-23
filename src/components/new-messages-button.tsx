'use client';

/** Shown over a chat when messages arrive while the player reads older ones. */
export function NewMessagesButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="btn-primary absolute bottom-5 left-1/2 z-10 -translate-x-1/2 !px-3 !py-1 text-xs"
    >
      New messages
    </button>
  );
}
