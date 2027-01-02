#import "CanonicalDatabaseFactory.h"
#import "CanonicalStorage/OfficialCanonicalFactory.h"

void OrotSetCanonicalStartupProtected(BOOL available) {
    orot::storage::setOfficialCanonicalStartupProtected(available);
}
