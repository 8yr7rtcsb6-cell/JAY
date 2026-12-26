import { useEffect, useRef } from 'react'
import { IconButton } from '@/components/IconButton'
import { useSendLabel } from '@/features/vision/PictureTray'
import { ListeningBar } from '@/features/voice/ListeningBar'
import { VoiceSetup } from '@/features/voice/VoiceSetup'
import { useChat } from '@/stores/chat'
import { useComputer } from '@/stores/computer'
import { usePictures } from '@/stores/pictures'
import { useSpeaker } from '@/stores/speaker'
import { useVoice } from '@/stores/voice'

/** Sent when someone only shows a picture. */
const DEFAULT_QUESTION = 'What do you see?'
const DEFAULT_READING = 'Summarise this document.'

export function Composer(): React.JSX.Element {
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const draft = useChat((state) => state.draft)
  const busy = useChat((state) => state.activeId !== null)
  const speaking = useSpeaker((state) => state.active)
  const canStop = busy || speaking
  const talking = useVoice((state) => state.talking)
  const needsSetup = useVoice((state) => state.needsSetup)
  const voiceError = useVoice((state) => state.error)
  const pictures = usePictures((state) => state.attached.length)
  const documents = usePictures((state) => state.documents.length)
  const picking = useComputer((state) => state.picking)
  const standard = pictures > 0 ? DEFAULT_QUESTION : documents > 0 ? DEFAULT_READING : ''
  const sendLabel = useSendLabel()
  const { ask, stop, setDraft } = useChat.getState()

  // Typing works straight away, also when the voice bar closes.
  useEffect(() => {
    if (!talking) inputRef.current?.focus()
  }, [talking, pictures, documents])

  if (talking) return <ListeningBar />

  const submit = (): void => {
    const text = draft.trim() || standard
    if (busy || !text) return
    // First, because a question about the screen comes back here until there is a picture.
    setDraft('')
    void ask(text)
  }

  const onKeyDown = (event: React.KeyboardEvent): void => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      submit()
    }
  }

  return (
    <div>
      {needsSetup && <VoiceSetup />}
      {voiceError && (
        <p role="alert" className="mb-2 animate-enter text-sm text-amber">
          {voiceError}
        </p>
      )}
      <form
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
        className="flex items-end gap-1.5 rounded-2xl border border-line bg-hull p-2 pl-4 transition-colors focus-within:border-cyan"
      >
        <textarea
          ref={inputRef}
          value={draft}
          rows={1}
          aria-label="Message JAY"
          placeholder={standard || 'Ask anything, or type / for a command'}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onKeyDown}
          className="field-sizing-content max-h-40 min-h-9 min-w-0 flex-1 resize-none py-1.5 leading-6 outline-none placeholder:text-mute"
        />
        <IconButton icon="document" label="Add a document" onClick={() => void useComputer.getState().pickDocuments()} />
        <IconButton icon="screen" label="Show JAY your screen" pressed={picking} onClick={() => useComputer.getState().openPicker(!picking)} />
        <IconButton
          icon="microphone"
          label="Talk to JAY"
          onClick={() => useVoice.getState().start()}
        />
        {canStop ? (
          <IconButton icon="stop" label="Stop" onClick={stop} className="bg-raised text-ink" />
        ) : (
          <IconButton
            type="submit"
            icon="send"
            label={sendLabel}
            disabled={!draft.trim() && !standard}
            className="bg-cyan text-abyss hover:bg-ink hover:text-abyss"
          />
        )}
      </form>
    </div>
  )
}
