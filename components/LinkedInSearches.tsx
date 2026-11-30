const ROLES = [
  'Java Developer',
  'Java Spring Boot Developer',
  'Java Backend Developer',
  'Full Stack Developer',
  'Backend Developer',
  'PHP Laravel Developer',
  'React.js Developer',
  'Software Engineer',
  'Software Developer',
]

const PLACES = [
  { key: 'chennai', label: 'Chennai', params: 'location=Chennai%2C%20Tamil%20Nadu%2C%20India' },
  { key: 'bengaluru', label: 'Bengaluru', params: 'location=Bengaluru%2C%20Karnataka%2C%20India' },
  { key: 'remote', label: 'Remote', params: 'location=India&f_WT=2' },
]

/**
 * A directory of LinkedIn searches, not a scraper: each link opens LinkedIn in
 * a new tab with the site's own "Past 24 hours" and newest-first filters. The
 * extension is what brings a posting back into the dashboard.
 */
function searchHref(role: string, place: (typeof PLACES)[number]): string {
  return `https://www.linkedin.com/jobs/search/?keywords=${encodeURIComponent(role)}&${place.params}&f_TPR=r86400&sortBy=DD`
}

export function LinkedInSearches() {
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Search LinkedIn</h2>
        <span className="hint">past 24 hours · newest first</span>
      </div>

      <div className="targets">
        {ROLES.map((role) => (
          <div className="target" key={role}>
            <span className="target-role">{role}</span>
            <span className="target-links">
              {PLACES.map((place) => (
                <a
                  key={place.key}
                  className="chip"
                  href={searchHref(role, place)}
                  target="_blank"
                  rel="noreferrer noopener"
                >
                  {place.label} ↗
                </a>
              ))}
            </span>
          </div>
        ))}
      </div>

      <p className="small muted" style={{ marginTop: '0.5rem' }}>
        Opens LinkedIn in a new tab. Open a posting there, then click the extension’s <b>Save this job</b> — it comes
        back here scored. Nothing is fetched or submitted by the server.
      </p>
    </section>
  )
}
