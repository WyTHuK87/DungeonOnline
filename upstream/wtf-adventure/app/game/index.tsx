import Canvas from '@/component/canvas';
import ChatInput from '@/component/chatInput';
import ChatBar from '@/component/chatBar';
import WorldBar from '@/component/worldBar';
import Bubbles from '@/component/bubbles';
import Map from '@/component/map';
import SettingsDialog from '@/component/settingsDialog';
import Notifications from '@/component/notifications';
import OnlinePlayers from '@/component/onlinePlayers';
import TelegramBridge from '@/component/telegramBridge';

const GamePage = () => {
    return (
        <div id="container">
            <TelegramBridge />
            <div id="border">
                <Bubbles />
                <div id="canvasLayers">
                    <Canvas id="background" />
                    <Canvas id="entities" />
                    <Canvas id="foreground" />
                    <Canvas id="cursor" />
                    <Canvas id="textCanvas" />
                </div>
                <WorldBar />
                <OnlinePlayers />
                <ChatBar />
                <SettingsDialog />
                <Map />
                <Notifications />
                <ChatInput />
            </div>
        </div>
    );
}

export default GamePage;
