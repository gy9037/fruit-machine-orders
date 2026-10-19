import { boot } from '../app/bootstrap';
import { render } from './render';
import './style.css';

const root = document.getElementById('app');
if (root) render(root, boot());
