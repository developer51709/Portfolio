// gitprofile.config.ts

const CONFIG = {
  github: {
    username: 'developer51709', // Your GitHub org/user name. (This is the only required config)
  },
  /**
   * If you are deploying to https://<USERNAME>.github.io/, for example your repository is at https://github.com/arifszn/arifszn.github.io, set base to '/'.
   * If you are deploying to https://<USERNAME>.github.io/<REPO_NAME>/,
   * for example your repository is at https://github.com/arifszn/portfolio, then set base to '/portfolio/'.
   */
  base: '/',
  projects: {
    github: {
      display: true, // Display GitHub projects?
      header: 'GitHub Projects',
      mode: 'automatic', // Mode can be: 'automatic' or 'manual'
      automatic: {
        sortBy: 'stars', // Sort projects by 'stars' or 'updated'
        limit: 8, // How many projects to display.
        exclude: {
          forks: true, // Forked projects will not be displayed if set to true.
          projects: [], // These projects will not be displayed. example: ['arifszn/my-project1', 'arifszn/my-project2']
        },
      },
      manual: {
        // Properties for manually specifying projects
        projects: ['developer51709/Niko', 'developer51709/Noxie'], // List of repository names to display. example: ['arifszn/my-project1', 'arifszn/my-project2']
      },
    },
    external: {
      header: 'My Projects',
      // To hide the `External Projects` section, keep it empty.
      projects: [
        /**
        {
          title: 'Project Name',
          description:
            'Lorem ipsum dolor sit amet, consectetur adipiscing elit. Sed euismod, nunc ut.',
          imageUrl:
            'https://img.freepik.com/free-vector/illustration-gallery-icon_53876-27002.jpg',
          link: 'https://example.com',
        },
        {
          title: 'Project Name',
          description:
            'Lorem ipsum dolor sit amet, consectetur adipiscing elit. Sed euismod, nunc ut.',
          imageUrl:
            'https://img.freepik.com/free-vector/illustration-gallery-icon_53876-27002.jpg',
          link: 'https://example.com',
        },
        **/
      ],
    },
  },
  seo: {
    title: 'Nyxen — Building Modern Web & Bot Experiences',
    description:
      'Exploring clean design, smooth interactions, and creative development across web and bot projects.',
    // Auto-generated OpenGraph image. `scripts/generate-og-image.mjs` builds
    // `public/og-image.svg` on every build with the current GitHub avatar
    // embedded, and wsrv.nl rasterizes it to PNG for crawlers (SVG alone is
    // not supported as og:image by most platforms). The `ts=` cache-buster
    // makes each build produce a fresh URL so the preview refreshes when the
    // avatar changes. Must be an absolute URL for crawlers.
    imageURL:
      'https://wsrv.nl/?url=' +
      encodeURIComponent(`https://nyxen.dev/og-image.svg?ts=${Date.now()}`) +
      '&output=png&w=1200&h=630',
  },
  social: {
    linkedin: '',
    x: 'nyxenwastaken',
    mastodon: '',
    researchGate: '',
    facebook: '',
    instagram: '',
    reddit: '',
    threads: '',
    youtube: 'nyxenwastaken', // example: 'pewdiepie'
    udemy: '',
    dribbble: '',
    behance: '',
    medium: '',
    dev: 'developer51709',
    stackoverflow: '32959452/soren', // example: '1/jeff-atwood'
    discord: 'itz.nyxen',
    telegram: '',
    website: '',
    phone: '+1 (762) 435-4135',
    email: 'sorenthedev@gmail.com',
    tiktok: 'sorenthedev', // example: 'myusername'
    twitch: 'nyxenthedev',
    snapchat: '', // example: 'myusername'
    pinterest: 'nyxenwastaken',
    bluesky: 'nyxen.dev', // example: 'user.bsky.social'
    patreon: '',
    spotify: '31kc6tv66sgkold3ojvlnyejkbn4', // example: 'myuserid'
    soundcloud: '', // example: 'myusername'
  },
  resume: {
    fileUrl: '', // Empty fileUrl will hide the `Download Resume` button.
  },
  googleAnalytics: {
    id: 'G-8SQNF5WJ9G', // GA3 tracking id/GA4 tag id UA-XXXXXXXXX-X | G-XXXXXXXXXX
  },
  // Track visitor interaction and behavior. https://www.hotjar.com
  hotjar: { id: '', snippetVersion: 6 },
  themeConfig: {
    defaultTheme: 'abyssdark',

    // Hides the switch in the navbar
    // Useful if you want to support a single color mode
    disableSwitch: false,

    // Should use the prefers-color-scheme media-query,
    // using user system preferences, instead of the hardcoded defaultTheme
    respectPrefersColorScheme: false,

    // Display the ring in Profile picture
    displayAvatarRing: true,

    // Available themes. To remove any theme, exclude from here.
    themes: ['abyssdark'],
  },

  /**
   * Lanyard Discord Presence integration.
   *
   * ⚠️ You must join discord.gg/lanyard for this integration to work.
   *    Simply join the server with the Discord account you want to track.
   *
   * To find your Discord User ID: open Discord, enable Developer Mode
   * (Settings → Advanced), then right-click your avatar and click "Copy User ID".
   */
  lanyard: {
    display: true,
    userId: '1052690741874401360',
  },

  /**
   * The /listening page reads this public stats.fm profile: recent streams and
   * the track playing right now. No key is involved; the profile only has to be
   * public and connected to Spotify on stats.fm.
   */
  listening: {
    // Which service the page starts on; the admin console can switch it at
    // runtime without a rebuild.
    source: 'statsfm' as 'spotify' | 'statsfm',
    statsfm: {
      username: 'nyxenwastaken',
    },
  },

  enablePWA: true,
};

export default CONFIG;
