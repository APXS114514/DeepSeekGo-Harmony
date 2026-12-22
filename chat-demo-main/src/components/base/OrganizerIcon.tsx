const paths = {
  folder: 'M2 6a2 2 0 0 1 2-2h5l2 2h9a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2ZM2 10h20',
  star: 'm12 2 3 6.5 7 1-5.1 5 .9 7-5.8-3.3-6 3.3 1-7-5-5 7-1Z',
  pin: 'M8 3h8m-7 0-.8 7L5 14v1h14v-1l-3.2-4L15 3m-3 12v7',
  outline: 'M4 5h1m3 0h12M4 12h1m3 0h12M4 19h1m3 0h12',
}
export const OrganizerIcon = ({
  name,
  filled = false,
}: {
  name: keyof typeof paths
  filled?: boolean
}) => (
  <svg
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill={filled ? 'currentColor' : 'none'}
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d={paths[name]} />
  </svg>
)
