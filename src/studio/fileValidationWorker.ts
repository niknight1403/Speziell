import { parentPort, workerData } from 'node:worker_threads';
import { checkFile } from './fileCheck.js';
if(parentPort)parentPort.postMessage(checkFile(Buffer.from(workerData)));
