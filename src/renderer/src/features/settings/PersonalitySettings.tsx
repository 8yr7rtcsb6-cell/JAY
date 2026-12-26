import { useEffect, useState } from 'react'
import { DEFAULT_SETTINGS } from '@shared/defaults'
import { HUMOURS, LENGTHS, MANNERS, PERSONALITY_LIMITS, type Personality } from '@shared/personality'
import { Button } from '@/components/Button'
import { Choices } from '@/components/Choices'
import { useSystem } from '@/stores/system'
import { Group } from './fields'

export function usePersonality(): [Personality, (patch: Partial<Personality>) => void] {
  const personality = useSystem((state) => state.settings.personality)
  return [personality, (patch) => void useSystem.getState().updateSettings({ personality: { ...useSystem.getState().settings.personality, ...patch } })]
}

/** Saved when the user leaves the field, so half a word never reaches a model. */
export function CallMeField(): React.JSX.Element {
  const [{ callMe }, update] = usePersonality()
  const [draft, setDraft] = useState(callMe)
  useEffect(() => setDraft(callMe), [callMe])
  return (
    <label className="block">
      What JAY calls you
      <input
        value={draft}
        maxLength={PERSONALITY_LIMITS.callMe}
        placeholder="Nothing in particular"
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => draft.trim() !== callMe && update({ callMe: draft })}
        onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
        className="field mt-1.5"
      />
    </label>
  )
}

export function PersonalitySettings(): React.JSX.Element {
  const [{ manner, humour, length, wishes }, update] = usePersonality()
  const [draft, setDraft] = useState(wishes)
  useEffect(() => setDraft(wishes), [wishes])
  return (
    <Group>
      <Choices label="Manner" options={MANNERS} value={manner} onChange={(next) => update({ manner: next })} />
      <Choices label="Humour" options={HUMOURS} value={humour} onChange={(next) => update({ humour: next })} />
      <Choices label="Length of written answers" options={LENGTHS} value={length} onChange={(next) => update({ length: next })} />
      <CallMeField />
      <label className="block">
        Anything else, in your own words
        <textarea
          value={draft}
          rows={4}
          maxLength={PERSONALITY_LIMITS.wishes}
          placeholder="Use British spelling. When I ask about code, show the code first."
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => draft.trim() !== wishes && update({ wishes: draft })}
          className="field mt-1.5 resize-y"
        />
      </label>
      <p className="text-sm text-mute">
        This goes to whichever model answers, also to a paid one, from the next message on. How closely it is followed depends on the model: small local ones often miss a
        point. It changes how JAY talks, never what it may do.
      </p>
      <Button onClick={() => update(DEFAULT_SETTINGS.personality)}>Back to JAY as usual</Button>
    </Group>
  )
}
