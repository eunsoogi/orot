import { describeClosedAnswerRequests } from '../testSupport/closedAnswerRequestSuite';
import { selectableModels } from '../testSupport/closedAnswerRoutes';

describeClosedAnswerRequests(selectableModels.slice(2, 4));
