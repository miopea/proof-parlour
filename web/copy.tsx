import React, { useState } from 'react'
export function Copy({ text }: { text: string }) {
  const [state, set] = useState('')
  return (
    <div className="snippet">
      <code>{text}</code>
      <button
        aria-label={'Copy ' + text.slice(0, 72)}
        className="light"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(text)
            set('Copied')
          } catch {
            set('Select the text to copy')
          }
        }}
      >
        {state || 'Copy'}
      </button>
    </div>
  )
}
