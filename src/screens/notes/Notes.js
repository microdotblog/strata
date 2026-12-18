import * as React from 'react';
import { observer } from 'mobx-react';
import { View } from 'react-native';
import Auth from '../../stores/Auth'
import NotesList from '../../components/notes/notes_list';

@observer
export default class NotesScreen extends React.Component {

  componentDidMount = async () => {
    const user = Auth.selected_user;
    if (!user) return;
    await user.hydrate();
    if (user !== Auth.selected_user) return;
    await user.check_for_exisence_of_secret_token();
    if (user === Auth.selected_user) Auth.restore_draft();
  }

  render() {
    return (
      <View style={{ flex: 1 }}>
        <NotesList />
      </View>
    )
  }

}