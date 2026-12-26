import './app.css';
import { mount } from 'svelte';
import App from './App.svelte';

import Review from './views/BatchReview.svelte';

// Draw once the typeface is in, so text doesn't reflow. A slow font never holds the page for long.
const font = Promise.all([400, 600, 700].map(w => document.fonts.load(`${w} 17px 'Schibsted Grotesk'`)));
const slow = new Promise(done => setTimeout(done, 400));

const target = document.getElementById('app')!;
const id = new URLSearchParams(location.search).get('review');
void Promise.race([font, slow]).catch(() => {}).then(() => {
  if (id && /^[\w-]{43}$/.test(id)) mount(Review, { target, props: { id } });
  else mount(App, { target });
});
