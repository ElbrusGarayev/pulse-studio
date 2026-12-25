import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
import './styles.css';
import { App } from './components/App.tsx';
import { boot } from './controller.ts';

createRoot(document.getElementById('root')!).render(<App />);
void boot();
