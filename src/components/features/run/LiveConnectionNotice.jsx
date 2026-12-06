import NoticeBanner from '../../common/NoticeBanner';
import FilesUnavailableText from '../../common/FilesUnavailableText';
import { liveConnectionBlocked } from '../../../utils/filesAvailability';
import { useRunnerSession } from '../../../utils/runnerSession';

/**
 * The Run panel's notice on a self-hosted server whose live connection cannot be made (src/transport/
 * serverBridge.js: neither a WebSocket nor long-polling connects): a program or a terminal still starts on the
 * server, but nothing it prints arrives - which without these words is a terminal with a blinking cursor and
 * no explanation. Gone as soon as the connection is there. Nothing on the desktop, which has no such connection.
 */
export default function LiveConnectionNotice() {
  const { live } = useRunnerSession();
  if (live !== 'blocked') return null;
  return (
    <NoticeBanner tone="warning" role="alert" testId="live-connection-blocked" className="border-b border-os-border shrink-0">
      <span><FilesUnavailableText reason={liveConnectionBlocked()} section="When the live connection is blocked" /></span>
    </NoticeBanner>
  );
}
