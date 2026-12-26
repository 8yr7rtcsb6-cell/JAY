export function Group({ title, about, children }: { title?: string; about?: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <section aria-label={title} className="space-y-5 border-t border-line py-6 first:border-t-0 first:pt-0">
      {title && (
        <div>
          <h4 className="font-wide text-lg font-semibold">{title}</h4>
          {about && <p className="mt-1 text-mute">{about}</p>}
        </div>
      )}
      {children}
    </section>
  )
}
