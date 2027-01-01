import { Character, GameFiles, Languages } from "./Settings";
import { useStore } from "./state";

/** The first thing a new player sees. The other pages stay open to them meanwhile. */
export function Setup() {
  const { setSetting } = useStore();
  return (
    <section className="page settings">
      <h2>Set up ExfilScout</h2>
      <section className="group"><h2>1. Language</h2><div><Languages /></div></section>
      <section className="group"><h2>2. Tasks</h2><div><GameFiles /></div></section>
      <section className="group"><h2>3. Character</h2><div><Character /></div></section>
      <section className="group"><h2>4. In the game</h2><div><p>Bind a screenshot key and play in borderless mode. Press the key in a raid to see where you are.</p></div></section>
      <div className="field"><button className="main" onClick={() => void setSetting("setup", true)}>Done</button></div>
    </section>
  );
}
