import { createRoot } from 'react-dom/client';
import { App } from './App';
import { linkChanger } from './changer/link';
import { initShell } from './platform/shell';
import { initPlayer } from './state/player';
import { initSettings } from './state/settings';
import './styles.css';

await initSettings();
await initShell();
await initPlayer();
linkChanger();
createRoot(document.getElementById('root')!).render(<App />);