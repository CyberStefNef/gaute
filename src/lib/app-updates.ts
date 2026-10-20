import * as Updates from 'expo-updates';
import { createUpdateChecker } from './update-controller';

export const checkAppUpdate = createUpdateChecker(Updates);
