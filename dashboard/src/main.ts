import './app.css';
import { mount } from 'svelte';
import App from './App.svelte';

import Review from './views/BatchReview.svelte';

const target = document.getElementById('app')!;
const id = new URLSearchParams(location.search).get('review');
if (id && /^[\w-]{43}$/.test(id)) mount(Review, { target, props:{ id } });
else mount(App, {target});
