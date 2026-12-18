// Puts OpenCV.js next to the app so it loads from the phone itself (works offline).
import fs from 'node:fs';
fs.mkdirSync('public', { recursive: true });
fs.copyFileSync('node_modules/@techstark/opencv-js/dist/opencv.js', 'public/opencv.js');
console.log('opencv.js copied to public/');
