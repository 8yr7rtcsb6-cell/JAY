import { useEffect, useRef, useState } from 'react'
import { IconButton } from '@/components/IconButton'
import { ReminderNotices } from '@/features/computer/ReminderNotices'
import { ScreenPicker, SharingBar } from '@/features/computer/ScreenPicker'
import { PictureTray } from '@/features/vision/PictureTray'
import { useChat } from '@/stores/chat'
import { Composer } from './Composer'
import { HistoryList } from './HistoryList'
import { MessageItem } from './MessageItem'
import { ModeSwitch } from './ModeSwitch'

const STARTERS = [
  { text: '/system', hint: 'Check this computer' },
  { text: '/help', hint: 'See every command' },
  { text: 'Explain closures in JavaScript with a small example', hint: 'Learn something' }
]

/** How close to the bottom still counts as reading the latest message. */
const FOLLOW_DISTANCE = 80

export function ChatPanel(): React.JSX.Element {
  const messages = useChat((state) => state.messages)
  const activeId = useChat((state) => state.activeId)
  const send = useChat((state) => state.send)
  const startNew = useChat((state) => state.startNew)
  const [showHistory, setShowHistory] = useState(false)
  const scrollRef = useRef<HTMLDivElement>(null)
  const following = useRef(true)

  useEffect(() => {
    const element = scrollRef.current
    if (!element) return
    const justSent = activeId !== null && messages.at(-1)?.content === ''
    if (following.current || justSent) element.scrollTop = element.scrollHeight
  }, [messages, activeId])

  // Sending from the history list goes back to the conversation.
  useEffect(() => {
    if (activeId) setShowHistory(false)
  }, [activeId])

  // Keep the latest message in view when the window is resized.
  useEffect(() => {
    const element = scrollRef.current
    if (!element) return
    const observer = new ResizeObserver(() => {
      if (following.current) element.scrollTop = element.scrollHeight
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const onScroll = (): void => {
    const element = scrollRef.current
    if (!element) return
    const { scrollHeight, scrollTop, clientHeight } = element
    following.current = scrollHeight - scrollTop - clientHeight < FOLLOW_DISTANCE
  }

  return (
    <section aria-label="Conversation" className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
      <header className="flex items-center gap-1">
        <h2 className="mr-auto text-lg font-medium">{showHistory ? 'History' : 'Conversation'}</h2>
        <IconButton
          icon="history"
          label="Conversation history"
          pressed={showHistory}
          onClick={() => setShowHistory(!showHistory)}
        />
        <IconButton
          icon="plus"
          label="New conversation"
          disabled={messages.length === 0}
          onClick={() => {
            startNew()
            setShowHistory(false)
          }}
        />
      </header>
      <div ref={scrollRef} onScroll={onScroll} className="relative -mr-4 min-h-0 flex-1 overflow-y-auto pr-4">
        {showHistory ? (
          <HistoryList onOpen={() => setShowHistory(false)} />
        ) : messages.length === 0 ? (
          <div className="flex min-h-full animate-enter flex-col justify-end pb-3">
            <ul className=" divide-y divide-line border-y border-line">
              {STARTERS.map(({ text, hint }) => (
                <li key={text}>
                  <button
                    type="button"
                    onClick={() => send(text)}
                    className="group flex w-full items-baseline justify-between gap-6 py-3 text-left"
                  >
                    <span className="transition-colors group-hover:text-cyan">{text}</span>
                    <span className="shrink-0 text-sm text-mute">{hint}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <ol className="flex flex-col gap-6 py-4">
            {messages.map((message, index) => (
              <MessageItem
                key={message.id}
                message={message}
                active={message.id === activeId}
                last={index === messages.length - 1}
              />
            ))}
          </ol>
        )}
      </div>
      <ModeSwitch />
      <ReminderNotices />
      <ScreenPicker />
      <SharingBar />
      <PictureTray />
      <Composer />
    </section>
  )
}
