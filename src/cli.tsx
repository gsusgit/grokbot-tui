#!/usr/bin/env node
// React and Ink pick their development or production build from NODE_ENV when
// they are first imported. The development build records a performance.measure
// entry per rendered component and never clears them, which leaked gigabytes in
// long sessions. Default to production, then load the app dynamically so this
// runs before any static import pulls React in. An explicit NODE_ENV still wins.
process.env.NODE_ENV ||= "production";

await import("./main.js");
